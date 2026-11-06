package server

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"sync"
	"sync/atomic"
)

type browserClient struct {
	info Object
	peer *Peer
}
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
	mu        sync.Mutex
	clients   map[string]*browserClient
	order     []string
	selection browserSelection
	ctx       context.Context
	cancel    context.CancelFunc
	config    Config
	events    *eventBus
	logs      *logger
	requests  *requestQueue
	closed    bool
}

func newBrowsers(config Config, events *eventBus, logs *logger, requests *requestQueue) (*browsers, error) {
	ctx, cancel := context.WithCancel(context.Background())
	b := &browsers{clients: map[string]*browserClient{}, selection: browserSelection{Revision: id()}, ctx: ctx, cancel: cancel, config: config, events: events, logs: logs, requests: requests}
	data, err := os.ReadFile(filepath.Join(config.Root, "runtime/browser.json"))
	if err == nil {
		if err := json.Unmarshal(data, &b.selection); err != nil {
			return nil, err
		}
		if b.selection.Revision == "" {
			return nil, errors.New("Invalid browser selection")
		}
	} else if !os.IsNotExist(err) {
		return nil, err
	}
	return b, nil
}
func (b *browsers) status() Object { b.mu.Lock(); defer b.mu.Unlock(); return b.statusLocked() }
func (b *browsers) statusLocked() Object {
	items := []any{}
	for _, client := range b.clients {
		value := clone(client.info)
		value["connected"] = true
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
	selection := browserSelection{Browser: clone(info), Revision: id()}
	if !b.config.Readonly {
		if err := writePrivate(filepath.Join(b.config.Root, "runtime/browser.json"), selection); err != nil {
			return err
		}
	}
	b.cancel()
	b.ctx, b.cancel = context.WithCancel(context.Background())
	b.selection = selection
	b.events.publish(Event{Name: "browser.selectionChanged", Payload: Object{}})
	b.events.publish(Event{Name: "browser.changed", Payload: Object{}})
	return nil
}
func (b *browsers) Select(id string) (Object, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.config.Readonly {
		return nil, fail("READ_ONLY", "Browser selection is read-only")
	}
	client := b.clients[id]
	if client == nil {
		return nil, fail("BROWSER_DISCONNECTED", "Connect this browser before selecting it")
	}
	if text(b.selection.Browser["id"]) != id {
		if err := b.selectLocked(client.info); err != nil {
			return nil, err
		}
	}
	return b.statusLocked(), nil
}
func (b *browsers) register(peer *Peer, input Object) error {
	if err := validate("browserRegister", input); err != nil {
		return err
	}
	reject := func(code, message string) error {
		peer.Send(Object{"type": "error", "requestId": nil, "code": code, "message": message})
		return errors.New(message)
	}
	if int(number(input["protocolVersion"])) != contracts.ProtocolVersion {
		return reject("PROTOCOL_INCOMPATIBLE", "Unsupported Native Messaging protocol version")
	}
	info := object(input["browser"])
	id := text(info["id"])
	b.mu.Lock()
	if b.closed || b.clients[id] != nil {
		b.mu.Unlock()
		return reject("BROWSER_ALREADY_CONNECTED", "Browser is already connected")
	}
	client := &browserClient{info: clone(info), peer: peer}
	b.clients[id] = client
	b.order = append(b.order, id)
	peer.mu.Lock()
	if peer.ctx.Err() != nil {
		peer.mu.Unlock()
		delete(b.clients, id)
		b.order = slices.DeleteFunc(b.order, func(value string) bool { return value == id })
		b.mu.Unlock()
		return fail("BROWSER_DISCONNECTED", "The browser disconnected")
	}
	peer.browserID = id
	peer.onClose = func() {
		b.mu.Lock()
		defer b.mu.Unlock()
		if b.clients[id] != client {
			return
		}
		delete(b.clients, id)
		b.order = slices.DeleteFunc(b.order, func(value string) bool { return value == id })
		if b.closed {
			return
		}
		if b.clients[text(b.selection.Browser["id"])] == nil {
			for _, id := range b.order {
				if remaining := b.clients[id]; remaining != nil {
					if err := b.selectLocked(remaining.info); err != nil {
						b.logs.write("error", "newsnext::connection", err.Error())
					}
					break
				}
			}
		}
		b.events.publish(Event{Name: "browser.changed", Payload: Object{}})
	}
	peer.mu.Unlock()
	if b.clients[text(b.selection.Browser["id"])] == nil {
		if err := b.selectLocked(info); err != nil {
			b.mu.Unlock()
			return err
		}
	}
	b.mu.Unlock()
	if err := peer.Send(Object{"type": "ready", "protocolVersion": contracts.ProtocolVersion, "daemonVersion": contracts.Version}); err != nil {
		return err
	}
	b.events.publish(Event{Name: "browser.changed", Payload: Object{}})
	return nil
}
func (b *browsers) Capture() *BrowserLease {
	b.mu.Lock()
	defer b.mu.Unlock()
	id := text(b.selection.Browser["id"])
	return &BrowserLease{ID: id, Revision: b.selection.Revision, client: b.clients[id], Context: b.ctx}
}
func (b *browsers) Assert(lease *BrowserLease) error {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.assertLocked(lease)
}
func (b *browsers) assertLocked(lease *BrowserLease) error {
	if b.selection.Revision != lease.Revision {
		return fail("BROWSER_CHANGED", "The selected browser changed; retry this request")
	}
	if lease.client == nil || b.clients[lease.ID] != lease.client {
		return fail("BROWSER_DISCONNECTED", "The browser is not connected")
	}
	return nil
}
func (b *browsers) Execute(ctx context.Context, request Object, lease *BrowserLease, target string) (json.RawMessage, error) {
	if err := validate("browserOperation", request); err != nil {
		return nil, err
	}
	b.mu.Lock()
	var client *browserClient
	if lease != nil {
		lease.Used.Store(true)
		if b.selection.Revision != lease.Revision {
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
	if client == nil || b.clients[text(client.info["id"])] != client {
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
	call := func() (json.RawMessage, error) {
		if request["name"] == "browser.fetch" {
			release, err := b.requests.acquire(ctx, text(object(request["input"])["url"]))
			if err != nil {
				return nil, err
			}
			defer release()
		}
		return client.peer.Call(ctx, "execute", Object{"request": request})
	}
	result, err := call()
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
