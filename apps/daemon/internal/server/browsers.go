package server

import (
	"context"
	"errors"
	"sync"
	"sync/atomic"
	"time"

	"github.com/MoeForge/moego/json"
)

type browserClient struct {
	revision     string
	rules        browserRuleState
	connection   browserConnection
	renameTicket string
	renameUntil  int64
	peer         *Peer
	session      *browserSession
	ready        bool
}

type BrowserLease struct {
	pinned       bool
	ID, Revision string
	client       *browserClient
	Context      context.Context
	Used         atomic.Bool
}
type browsers struct {
	app             *Server
	tickets         map[string]*browserClient
	tokens          map[string]*browserClient
	mu              sync.Mutex
	clients         map[string]*browserClient
	selection       browserSelection
	sessionRevision string
	ctx             context.Context
	cancel          context.CancelFunc
	config          Config
	events          *eventBus
	closed          bool
	workspace       *Workspace
}

func newBrowsers(config Config, events *eventBus, workspace *Workspace) *browsers {
	ctx, cancel := context.WithCancel(context.Background())
	return &browsers{tickets: map[string]*browserClient{}, tokens: map[string]*browserClient{}, clients: map[string]*browserClient{}, selection: workspace.browserSelection(), ctx: ctx, cancel: cancel, config: config, events: events, workspace: workspace}
}
func (b *browsers) status() Object { b.mu.Lock(); defer b.mu.Unlock(); return b.statusLocked() }
func (b *browsers) register(peer *Peer, input Object) error {
	return b.registerInstallation(peer, input, id())
}
func (b *browsers) registerInstallation(peer *Peer, input Object, connectionID string) error {
	if err := validate("browserRegister", input); err != nil {
		return err
	}
	if int(number(input["protocolVersion"])) != contracts.ProtocolVersion {
		_ = peer.Send(Object{"type": "error", "code": "PROTOCOL_INCOMPATIBLE", "message": "Reload the NewsNext browser extension and App"})
		return errors.New("Unsupported Native Messaging protocol version")
	}
	ticket, err := token()
	if err != nil {
		return err
	}
	credential, err := token()
	if err != nil {
		return err
	}
	info := object(input["browser"])
	installationID := text(info["installationId"])
	b.mu.Lock()
	for _, saved := range b.selection.Connections {
		if saved.InstallationID == installationID {
			connectionID = saved.ID
			break
		}
	}
	// Parallel native handshakes may precede the first successful HTTP stream.
	for _, pending := range b.clients {
		if pending.connection.InstallationID == installationID {
			b.mu.Unlock()
			return fail("BROWSER_ALREADY_CONNECTED", "Extension installation is already connected")
		}
	}
	if b.closed || b.clients[connectionID] != nil {
		b.mu.Unlock()
		return fail("BROWSER_ALREADY_CONNECTED", "Browser is already connected")
	}
	c := browserConnection{ID: connectionID, InstallationID: installationID, Browser: text(info["browser"]), ExtensionVersion: text(info["extensionVersion"])}
	sessionCtx, cancel := context.WithCancel(peer.ctx)
	client := &browserClient{revision: id(), connection: c, peer: peer, session: &browserSession{ctx: sessionCtx, cancel: cancel, token: credential, ticket: ticket, expiresAt: now() + 30000, commands: make(chan Object, 64), pending: map[string]*browserRequest{}}}
	// The extension clears session rules before registering this connection.
	client.rules.revision = emptyBrowserRulePlan.revision
	b.clients[connectionID] = client
	b.tickets[ticket] = client
	peer.mu.Lock()
	if peer.ctx.Err() != nil {
		peer.mu.Unlock()
		b.mu.Unlock()
		b.disconnect(client)
		return fail("BROWSER_DISCONNECTED", "Browser disconnected")
	}
	peer.connectionID = connectionID
	peer.onClose = func() { b.disconnect(client) }
	peer.mu.Unlock()
	b.mu.Unlock()
	if b.app == nil {
		peer.Close()
		return errors.New("Browser HTTP service is unavailable")
	}
	if err := peer.Send(Object{"type": "ready", "protocolVersion": contracts.ProtocolVersion, "daemonVersion": contracts.Version, "url": b.app.web.localURL(), "ticket": ticket}); err != nil {
		peer.Close()
		return err
	}
	// A handshake that never establishes its HTTP session must not reserve an identity.
	time.AfterFunc(30*time.Second, func() {
		b.mu.Lock()
		expired := !client.ready
		b.mu.Unlock()
		if expired {
			peer.Close()
		}
	})
	return nil
}
func (b *browsers) disconnect(client *browserClient) {
	client.session.close()
	b.mu.Lock()
	defer b.mu.Unlock()
	connectionID := client.connection.ID
	if b.clients[connectionID] != client {
		return
	}
	delete(b.clients, connectionID)
	delete(b.tickets, client.session.ticket)
	delete(b.tokens, client.session.token)
	if b.closed {
		return
	}
	if connectionID == b.selection.DefaultID {
		b.cancel()
		if client.ready {
			b.events.publish(Event{Name: "browser.offline", Payload: Object{}})
		}
	}
	b.events.publish(Event{Name: "browser.changed", Payload: Object{}})
}

func (b *browsers) readyClientLocked(id string) *browserClient {
	client := b.clients[id]
	if b.closed || client == nil || !client.ready || client.session.ctx.Err() != nil {
		return nil
	}
	return client
}

// A pinned extension remains available even if the default is offline.
func (b *browsers) onlineContext(connectionID string) context.Context {
	if b == nil {
		return nil
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	if connectionID == "" {
		connectionID = b.selection.DefaultID
	}
	if client := b.readyClientLocked(connectionID); client != nil {
		return client.session.ctx
	}
	return nil
}

func (c *browserClient) lease() *BrowserLease {
	return &BrowserLease{ID: c.connection.ID, pinned: true, client: c, Revision: c.revision, Context: c.session.ctx}
}

// Default leases end when the choice changes. Explicit leases belong to one
// connection, even when it happens to be the current default.
func (b *browsers) Capture(connectionID string) *BrowserLease {
	if b == nil {
		return nil
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	if connectionID != "" {
		if client := b.readyClientLocked(connectionID); client != nil {
			return client.lease()
		}
		return &BrowserLease{ID: connectionID, pinned: true, Context: context.Background()}
	}
	id := b.selection.DefaultID
	return &BrowserLease{ID: id, Revision: b.sessionRevision, client: b.readyClientLocked(id), Context: b.ctx}
}
func (b *browsers) Assert(lease *BrowserLease) error {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.assertLocked(lease)
}
func (b *browsers) assertLocked(lease *BrowserLease) error {
	if !lease.pinned && b.sessionRevision != lease.Revision {
		return fail("BROWSER_CHANGED", "The selected browser changed; retry this request")
	}
	if lease.client == nil || b.readyClientLocked(lease.ID) != lease.client {
		return fail("BROWSER_DISCONNECTED", "The browser is not connected")
	}
	return nil
}
func (b *browsers) Execute(ctx context.Context, request Object, lease *BrowserLease) (json.RawMessage, error) {
	if request["name"] == "browser.fetch" {
		return nil, invalid("Fetch requires the streamed HTTP transport")
	}
	if err := validate("browserOperation", request); err != nil {
		return nil, err
	}
	if lease == nil {
		return nil, fail("BROWSER_DISCONNECTED", "The browser is not connected")
	}
	lease.Used.Store(true)
	if lease.ID == "" {
		return nil, fail("BROWSER_NOT_SELECTED", "Connect a browser extension to continue")
	}
	if err := b.Assert(lease); err != nil {
		return nil, err
	}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	stop := context.AfterFunc(lease.Context, cancel)
	defer stop()
	result, err := lease.client.session.call(ctx, request)
	if changed := b.Assert(lease); changed != nil {
		return nil, changed
	}
	return result, err
}
func (b *browsers) close() {
	b.mu.Lock()
	b.closed = true
	b.cancel()
	clients := []*Peer{}
	for _, client := range b.clients {
		clients = append(clients, client.peer)
	}
	b.mu.Unlock()
	for _, peer := range clients {
		peer.Close()
	}
}

func (b *browsers) PublishCurrent(lease *BrowserLease, event Event) error {
	b.mu.Lock()
	defer b.mu.Unlock()
	if lease.Used.Load() {
		if err := b.assertLocked(lease); err != nil {
			return err
		}
	}
	b.events.publish(event)
	return nil
}
