package server

import (
	"context"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"
)

// A connection survives browser restarts and explicit replacement of an
// extension installation. Sessions and their credentials are never persisted.
type browserConnection struct {
	ID               string `json:"id"`
	InstallationID   string `json:"installationId"`
	Browser          string `json:"browser"`
	ExtensionVersion string `json:"extensionVersion"`
	Name             string `json:"name,omitempty"`
}

type browserSelection struct {
	DefaultID   string              `json:"defaultBrowserConnectionId,omitempty"`
	Connections []browserConnection `json:"connections,omitempty"`
	Revision    string              `json:"revision"`
}

func (s browserSelection) index(id string) int {
	return slices.IndexFunc(s.Connections, func(c browserConnection) bool { return c.ID == id })
}

func (c browserConnection) public() Object {
	out := Object{"id": c.ID, "browser": c.Browser, "extensionVersion": c.ExtensionVersion}
	if c.Name != "" {
		out["name"] = c.Name
	}
	return out
}

func (b *browsers) statusLocked() Object {
	items := make([]any, 0, len(b.selection.Connections))
	for _, c := range b.selection.Connections {
		item := c.public()
		item["connected"] = b.readyClientLocked(c.ID) != nil
		items = append(items, item)
	}
	var selected any
	if b.selection.DefaultID != "" {
		selected = b.selection.DefaultID
	}
	return Object{"browsers": items, "defaultBrowserConnectionId": selected, "revision": b.selection.Revision, "readonly": b.config.Readonly}
}

// Keep the reference check and the write in one Workspace critical section.
func (b *browsers) saveLocked(next browserSelection, removed string) error {
	changed := next.DefaultID != b.selection.DefaultID
	if changed {
		next.Revision = id()
	}
	if !b.config.Readonly {
		if _, err := b.workspace.updateConfig(func(config *persistedConfig, data ApplicationData) error {
			if removed != "" {
				for _, card := range data.LiveCards {
					if card.BrowserConnectionID == removed {
						return fail("BROWSER_IN_USE", "This connection is still used by a card")
					}
				}
				for _, widget := range data.LiveWidgets {
					if widget.BrowserConnectionID == removed {
						return fail("BROWSER_IN_USE", "This connection is still used by a widget")
					}
				}
			}
			config.Browser = next
			return nil
		}); err != nil {
			return err
		}
	}
	b.selection = next
	if changed {
		b.rotateDefaultLocked()
		b.events.publish(Event{Name: "browser.selectionChanged", Payload: Object{}})
	}
	return nil
}

func (b *browsers) rotateDefaultLocked() {
	b.cancel()
	b.ctx, b.cancel = context.WithCancel(context.Background())
	b.sessionRevision = id()
}

// Only a completed HTTP handshake can create a saved connection.
func (b *browsers) connectedLocked(client *browserClient) error {
	next := b.selection
	c := client.connection
	i := next.index(c.ID)
	if i >= 0 {
		c.Name = next.Connections[i].Name
	}
	if i < 0 || next.Connections[i] != c {
		next.Connections = slices.Clone(next.Connections)
		if i < 0 {
			next.Connections = append(next.Connections, c)
		} else {
			next.Connections[i] = c
		}
		if next.DefaultID == "" {
			next.DefaultID = c.ID
		}
		if err := b.saveLocked(next, ""); err != nil {
			return err
		}
	}
	if c.ID == next.DefaultID && (b.sessionRevision == "" || b.ctx.Err() != nil) {
		b.rotateDefaultLocked()
	}
	client.ready = true
	b.events.publish(Event{Name: "browser.changed", Payload: Object{}})
	return nil
}

func (b *browsers) Select(connectionID string) (Object, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.config.Readonly {
		return nil, fail("READ_ONLY", "Browser selection is read-only")
	}
	if b.readyClientLocked(connectionID) == nil {
		return nil, fail("BROWSER_DISCONNECTED", "Connect this browser before selecting it")
	}
	if b.selection.DefaultID != connectionID {
		next := b.selection
		next.DefaultID = connectionID
		if err := b.saveLocked(next, ""); err != nil {
			return nil, err
		}
		b.events.publish(Event{Name: "browser.changed", Payload: Object{}})
	}
	return b.statusLocked(), nil
}

func (b *browsers) rename(connectionID, name, radarTicket string) (Object, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.config.Readonly {
		return nil, fail("READ_ONLY", "Browser connections are read-only")
	}
	if radarTicket != "" {
		client := b.readyClientLocked(connectionID)
		if client == nil || client.renameTicket != radarTicket || client.renameUntil <= now() {
			return nil, fail("FORBIDDEN", "Open Radar again to rename this connection")
		}
	}
	next := b.selection
	i := next.index(connectionID)
	if i < 0 {
		return nil, invalid("Unknown browser connection")
	}
	name = strings.TrimSpace(name)
	if utf8.RuneCountInString(name) > 48 || strings.IndexFunc(name, unicode.IsControl) >= 0 {
		return nil, invalid("Invalid connection name")
	}
	c := next.Connections[i]
	if name != c.Name {
		for _, other := range next.Connections {
			if name != "" && other.ID != connectionID && other.Browser == c.Browser && strings.EqualFold(other.Name, name) {
				return nil, fail("BROWSER_NAME_TAKEN", "This connection name is already in use")
			}
		}
		c.Name = name
		next.Connections = slices.Clone(next.Connections)
		next.Connections[i] = c
		if err := b.saveLocked(next, ""); err != nil {
			return nil, err
		}
		b.events.publish(Event{Name: "browser.changed", Payload: Object{}})
	}
	return c.public(), nil
}

// Never move a live session (including pending requests) across accounts.
// Retire the replacement peer and let the extension authenticate again.
func (b *browsers) manage(method, connectionID, replacementID string) (Object, error) {
	b.mu.Lock()
	var retire *Peer
	defer func() {
		b.mu.Unlock()
		if retire != nil {
			retire.Close()
		}
	}()
	if b.config.Readonly {
		return nil, fail("READ_ONLY", "Browser connections are read-only")
	}
	next := b.selection
	i := next.index(connectionID)
	if i < 0 || b.clients[connectionID] != nil {
		return nil, fail("BROWSER_CONFLICT", "Choose an offline connection")
	}
	next.Connections = slices.Clone(next.Connections)
	remove := i
	var client *browserClient
	if method == "app.relinkBrowserConnection" {
		remove = next.index(replacementID)
		client = b.readyClientLocked(replacementID)
		if remove < 0 || client == nil || next.Connections[remove].Browser != next.Connections[i].Browser {
			return nil, fail("BROWSER_CONFLICT", "Choose a connected profile of the same browser")
		}
		next.Connections[i].InstallationID = next.Connections[remove].InstallationID
		next.Connections[i].ExtensionVersion = next.Connections[remove].ExtensionVersion
		if next.DefaultID == replacementID {
			next.DefaultID = connectionID
		}
	} else if next.DefaultID == connectionID {
		if len(next.Connections) > 1 {
			return nil, fail("BROWSER_DEFAULT", "Choose another default connection first")
		}
		next.DefaultID = ""
	}
	removed := next.Connections[remove].ID
	next.Connections = slices.Delete(next.Connections, remove, remove+1)
	if err := b.saveLocked(next, removed); err != nil {
		return nil, err
	}
	if client != nil {
		retire = client.peer
		delete(b.clients, removed)
		delete(b.tokens, client.session.token)
		client.session.cancel()
	}
	b.events.publish(Event{Name: "browser.changed", Payload: Object{}})
	return b.statusLocked(), nil
}
