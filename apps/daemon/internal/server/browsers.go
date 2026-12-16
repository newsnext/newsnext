package server

import (
	"context"
	"errors"
	"slices"
	"sort"
	"sync"
	"sync/atomic"
	"time"

	"github.com/MoeForge/moego/json"
)

type browserClient struct {
	rules   browserRuleState
	info    Object
	peer    *Peer
	session *browserSession
	ready   bool
}
type browserLeaseKey struct{}

type BrowserLease struct {
	ID, Revision string
	client       *browserClient
	Context      context.Context
	Used         atomic.Bool
}
type browserSelection struct {
	Browser  Object `json:"browser"`
	Revision string `json:"revision"`
}
type browsers struct {
	app             *Server
	tickets         map[string]*browserClient
	tokens          map[string]*browserClient
	mu              sync.Mutex
	clients         map[string]*browserClient
	order           []string
	selection       browserSelection
	sessionRevision string
	ctx             context.Context
	cancel          context.CancelFunc
	config          Config
	events          *eventBus
	logs            *logger
	requests        *requestQueue
	closed          bool
	workspace       *Workspace

	online       context.Context
	cancelOnline context.CancelFunc
}

func newBrowsers(config Config, events *eventBus, logs *logger, requests *requestQueue, workspace *Workspace) *browsers {
	ctx, cancel := context.WithCancel(context.Background())
	return &browsers{tickets: map[string]*browserClient{}, tokens: map[string]*browserClient{}, clients: map[string]*browserClient{}, selection: workspace.browserSelection(), ctx: ctx, cancel: cancel, config: config, events: events, logs: logs, requests: requests, workspace: workspace}
}
func (b *browsers) status() Object { b.mu.Lock(); defer b.mu.Unlock(); return b.statusLocked() }
func (b *browsers) statusLocked() Object {
	items := []any{}
	for _, client := range b.clients {
		value := clone(client.info)
		value["connected"] = client.ready
		items = append(items, value)
	}
	selected := text(b.selection.Browser["id"])
	if selected != "" && b.clients[selected] == nil {
		value := clone(b.selection.Browser)
		value["connected"] = false
		items = append(items, value)
	}
	sort.Slice(items, func(i, j int) bool { return text(object(items[i])["id"]) < text(object(items[j])["id"]) })
	var selectedID any
	if selected != "" {
		selectedID = selected
	}
	return Object{"browsers": items, "selectedBrowserId": selectedID, "revision": b.selection.Revision, "readonly": b.config.Readonly}
}
func (b *browsers) selectLocked(info Object) error {
	changed := text(b.selection.Browser["id"]) != text(info["id"])
	selection := b.selection
	if changed {
		selection = browserSelection{Browser: clone(info), Revision: id()}
	}
	if changed && !b.config.Readonly {
		if _, err := b.workspace.updateConfig(func(config *persistedConfig, _ ApplicationData) error {
			config.Browser = selection
			return nil
		}); err != nil {
			return err
		}
	}
	b.cancel()
	b.ctx, b.cancel = context.WithCancel(context.Background())
	b.selection = selection
	// A new connection invalidates credential-dependent work, not the user's choice.
	b.sessionRevision = id()
	if b.online == nil {
		b.online, b.cancelOnline = context.WithCancel(context.Background())
	}
	if changed {
		b.events.publish(Event{Name: "browser.selectionChanged", Payload: Object{}})
	}
	return nil
}
func (b *browsers) Select(id string) (Object, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.config.Readonly {
		return nil, fail("READ_ONLY", "Browser selection is read-only")
	}
	client := b.clients[id]
	if client == nil || !client.ready {
		return nil, fail("BROWSER_DISCONNECTED", "Connect this browser before selecting it")
	}
	if text(b.selection.Browser["id"]) != id {
		if err := b.selectLocked(client.info); err != nil {
			return nil, err
		}
		b.events.publish(Event{Name: "browser.changed", Payload: Object{}})
	}
	return b.statusLocked(), nil
}
func (b *browsers) register(peer *Peer, input Object) error {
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
	browserID := text(info["id"])
	sessionCtx, cancel := context.WithCancel(peer.ctx)
	client := &browserClient{info: clone(info), peer: peer, session: &browserSession{ctx: sessionCtx, cancel: cancel, token: credential, ticket: ticket, expiresAt: now() + 30000, commands: make(chan Object, 64), pending: map[string]*browserRequest{}}}
	// The extension clears session rules before registering this connection.
	client.rules.revision = fingerprint("browser-rules", []any{})
	b.mu.Lock()
	if b.closed || b.clients[browserID] != nil {
		b.mu.Unlock()
		cancel()
		return fail("BROWSER_ALREADY_CONNECTED", "Browser is already connected")
	}
	b.clients[browserID] = client
	b.order = append(b.order, browserID)
	b.tickets[ticket] = client
	peer.mu.Lock()
	if peer.ctx.Err() != nil {
		peer.mu.Unlock()
		b.mu.Unlock()
		b.disconnect(client)
		return fail("BROWSER_DISCONNECTED", "Browser disconnected")
	}
	peer.browserID = browserID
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
	browserID := text(client.info["id"])
	if b.clients[browserID] != client {
		return
	}
	delete(b.clients, browserID)
	delete(b.tickets, client.session.ticket)
	delete(b.tokens, client.session.token)
	b.order = slices.DeleteFunc(b.order, func(value string) bool { return value == browserID })
	if b.closed {
		return
	}
	if selected := b.clients[text(b.selection.Browser["id"])]; selected == nil || !selected.ready {
		b.cancel()
		for _, id := range b.order {
			if remaining := b.clients[id]; remaining != nil && remaining.ready {
				if err := b.selectLocked(remaining.info); err != nil {
					b.logs.write("error", "newsnext::connection", err.Error())
				}
				break
			}
		}
	}
	// End availability only after attempting failover.
	selected := b.clients[text(b.selection.Browser["id"])]
	if (selected == nil || !selected.ready) && b.endAvailabilityLocked() {
		b.events.publish(Event{Name: "browser.offline", Payload: Object{}})
	}
	b.events.publish(Event{Name: "browser.changed", Payload: Object{}})
}

func (b *browsers) endAvailabilityLocked() bool {
	if b.online == nil {
		return false
	}
	b.cancelOnline()
	b.online, b.cancelOnline = nil, nil
	return true
}

// onlineContext spans failover between ready browsers and ends when availability is lost.
func (b *browsers) onlineContext() context.Context {
	if b == nil {
		return nil
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.online
}
func (b *browsers) Capture() *BrowserLease {
	b.mu.Lock()
	defer b.mu.Unlock()
	id := text(b.selection.Browser["id"])
	return &BrowserLease{ID: id, Revision: b.sessionRevision, client: b.clients[id], Context: b.ctx}
}
func (b *browsers) Assert(lease *BrowserLease) error {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.assertLocked(lease)
}
func (b *browsers) assertLocked(lease *BrowserLease) error {
	if b.sessionRevision != lease.Revision {
		return fail("BROWSER_CHANGED", "The selected browser changed; retry this request")
	}
	if lease.client == nil || b.clients[lease.ID] != lease.client || !lease.client.ready {
		return fail("BROWSER_DISCONNECTED", "The browser is not connected")
	}
	return nil
}
func (b *browsers) Execute(ctx context.Context, request Object, lease *BrowserLease, target string) (json.RawMessage, error) {
	if request["name"] == "browser.fetch" {
		return nil, invalid("Fetch requires the streamed HTTP transport")
	}
	if err := validate("browserOperation", request); err != nil {
		return nil, err
	}
	b.mu.Lock()
	var client *browserClient
	if lease != nil {
		lease.Used.Store(true)
		if b.sessionRevision != lease.Revision {
			b.mu.Unlock()
			return nil, fail("BROWSER_CHANGED", "The selected browser changed; retry this request")
		}
		if lease.ID == "" {
			b.mu.Unlock()
			return nil, fail("BROWSER_NOT_SELECTED", "Connect a browser extension to continue")
		}
		client = lease.client
	} else {
		client = b.clients[target]
	}
	if client == nil || !client.ready || b.clients[text(client.info["id"])] != client {
		b.mu.Unlock()
		return nil, fail("BROWSER_DISCONNECTED", "The browser is not connected")
	}
	b.mu.Unlock()
	if lease != nil {
		merged, cancel := context.WithCancel(ctx)
		defer cancel()
		stop := context.AfterFunc(lease.Context, cancel)
		defer stop()
		ctx = merged
	}
	result, err := client.session.call(ctx, request)
	if lease != nil {
		if changed := b.Assert(lease); changed != nil {
			return nil, changed
		}
	}
	if err != nil && client.peer.ctx.Err() != nil {
		return nil, fail("BROWSER_DISCONNECTED", "The browser disconnected")
	}
	return result, err
}
func (b *browsers) close() {
	b.mu.Lock()
	b.closed = true
	b.endAvailabilityLocked()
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
