package server

import (
	"context"
	"encoding/xml"
	"io"
	"net/url"
	"strings"
	"time"

	"github.com/MoeForge/moego/json"
)

type radarDelivery struct {
	origin, ticket string
	sent           chan bool
}

// Only the authenticated desktop stream receives the single-use ticket.
func (s *Server) openRadar(lease *BrowserLease, input Object) (Object, error) {
	w := s.web
	if w == nil {
		return nil, fail("DAEMON_STOPPING", "NewsNext Server is starting")
	}
	w.mu.Lock()
	desktop := w.desktopRadar
	delivery, err := w.prepareRadarLocked(lease, input)
	w.mu.Unlock()
	if err != nil {
		return nil, err
	}
	select {
	case desktop <- delivery:
		if <-delivery.sent {
			return Object{}, nil
		}
	case <-time.After(500 * time.Millisecond):
	}
	w.mu.Lock()
	delete(w.radar, delivery.ticket)
	w.mu.Unlock()
	return nil, fail("RPC_DISCONNECTED", "NewsNext desktop is disconnected")
}

func (w *webServer) prepareRadarLocked(lease *BrowserLease, input Object) (radarDelivery, error) {
	if !w.enabled {
		return radarDelivery{}, fail("FORBIDDEN", "Enable Web access in NewsNext to use Radar")
	}
	if w.desktopRadar == nil {
		return radarDelivery{}, fail("RPC_DISCONNECTED", "NewsNext desktop is disconnected")
	}
	current := now()
	for key, session := range w.radar {
		if session.expiresAt <= current {
			delete(w.radar, key)
		}
	}
	if len(w.radar) >= 32 {
		return radarDelivery{}, fail("RPC_OVERLOADED", "Too many pending Radar requests")
	}
	ticket, err := token()
	if err != nil {
		return radarDelivery{}, err
	}
	origin := w.loopbackURLLocked()
	w.radar[ticket] = radarSession{expiresAt: current + (5 * time.Minute).Milliseconds(), lease: lease, input: input, origin: origin}
	return radarDelivery{origin: origin, ticket: ticket, sent: make(chan bool, 1)}, nil
}

func (w *webServer) discoverRadar(ctx context.Context, origin, ticket string) (any, error) {
	w.mu.Lock()
	session, ok := w.radar[ticket]
	if !ok || session.expiresAt <= now() || origin != session.origin {
		w.mu.Unlock()
		return nil, fail("FORBIDDEN", "Radar request expired. Open Radar again from the extension.")
	}
	if session.active {
		w.mu.Unlock()
		return nil, fail("RPC_OVERLOADED", "Radar discovery is already running")
	}
	session.active = true
	w.radar[ticket] = session
	w.mu.Unlock()

	result, err := w.app.radar(ctx, session.input, session.lease)
	w.mu.Lock()
	if err == nil || session.expiresAt <= now() {
		delete(w.radar, ticket)
	} else {
		session.active = false
		w.radar[ticket] = session
	}
	w.mu.Unlock()
	if err != nil {
		return nil, err
	}
	connection, err := w.app.browsers.radarConnection(session.lease)
	if err != nil {
		return nil, err
	}
	return Object{"suggestions": result, "connection": connection}, nil
}

// The launcher cannot use the native Settings credential. Issue a separate
// short-lived capability for naming only the originating connection.
func (b *browsers) radarConnection(lease *BrowserLease) (Object, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	i := b.selection.index(lease.ID)
	if i < 0 || b.assertLocked(lease) != nil {
		return nil, fail("BROWSER_DISCONNECTED", "Open Radar again from the connected profile")
	}
	saved := b.selection.Connections[i]
	connection := saved.public()
	for _, other := range b.selection.Connections {
		if saved.Browser == other.Browser && saved.ID != other.ID {
			connection["multipleProfiles"] = true
			break
		}
	}
	if !b.config.Readonly {
		ticket, err := token()
		if err != nil {
			return nil, err
		}
		lease.client.renameTicket = ticket
		lease.client.renameUntil = now() + (5 * time.Minute).Milliseconds()
		connection["renameTicket"] = ticket
	}
	return connection, nil
}

func (s *Server) radarCount(ctx context.Context, input Object) (any, error) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	_, plan, err := s.radarPlan(ctx, text(input["url"]))
	if err != nil {
		return nil, err
	}
	return Object{"count": plan["count"]}, nil
}

func (s *Server) radar(ctx context.Context, input Object, lease *BrowserLease) (any, error) {
	matcher, plan, err := s.radarPlan(ctx, text(input["url"]))
	if err != nil {
		return nil, err
	}
	page := Object{"url": input["url"], "title": input["title"]}
	if len(array(plan["pageParams"])) != 0 || len(array(plan["pageQueries"])) != 0 {
		if lease == nil {
			return nil, invalid("Radar page inspection requires the originating browser")
		}
		delete(plan, "count")
		plan["tabId"], plan["url"] = input["tabId"], input["url"]
		body, err := s.browsers.Execute(ctx, Object{"name": "browser.radar", "input": plan}, lease)
		if err != nil {
			return nil, err
		}
		var values Object
		if err := json.Unmarshal(body, &values); err != nil {
			return nil, err
		}
		page["pageParamValues"], page["pageSelections"] = values["pageParamValues"], values["pageSelections"]
	}
	results, err := matcher.suggestions(ctx, page)
	if err != nil {
		return nil, err
	}
	if lease != nil {
		for _, suggestion := range results {
			object(suggestion)["browserConnectionId"] = lease.ID
		}
	}
	data, err := marshal(results)
	if err != nil {
		return nil, err
	}
	if len(data) > 16<<20 {
		return nil, invalid("Radar result exceeds 16 MiB")
	}
	return json.RawMessage(data), nil
}

func (s *Server) importOPML(ctx context.Context, body string) (any, error) {
	if len(body) > 16<<20 {
		return nil, invalid("OPML exceeds size limit")
	}
	decoder := xml.NewDecoder(strings.NewReader(body))
	title := "Imported Feeds"
	type subscription struct{ url, title string }
	feeds := []subscription{}
	seen := map[string]bool{}
	root := ""
	depth := 0
	for {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		token, err := decoder.Token()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, err
		}
		switch value := token.(type) {
		case xml.StartElement:
			depth++
			if depth == 1 {
				root = value.Name.Local
			}
			if value.Name.Local == "title" {
				var text string
				if err := decoder.DecodeElement(&text, &value); err != nil {
					return nil, err
				}
				depth--
				if strings.TrimSpace(text) != "" {
					title = strings.TrimSpace(text)
				}
			}
			if value.Name.Local == "outline" {
				attributes := map[string]string{}
				for _, attribute := range value.Attr {
					attributes[strings.ToLower(attribute.Name.Local)] = attribute.Value
				}
				address := strings.TrimSpace(attributes["xmlurl"])
				parsed, err := url.Parse(address)
				if address == "" || err != nil || parsed.User != nil || parsed.Host == "" || (parsed.Scheme != "http" && parsed.Scheme != "https") || seen[address] {
					continue
				}
				if len(feeds) >= 10000 {
					return nil, invalid("Too many OPML subscriptions")
				}
				seen[address] = true
				name := attributes["title"]
				if name == "" {
					name = attributes["text"]
				}
				feeds = append(feeds, subscription{address, name})
			}
		case xml.EndElement:
			depth--
		}
	}
	if root != "opml" || len(feeds) == 0 {
		return nil, invalid("OPML contains no RSS subscriptions")
	}
	return s.workspace.Mutate(ctx, func(state *State) (any, error) {
		definitions := map[string]Object{rssFeedID: builtinRSSFeed()}
		created, err := mutateData(&state.Data, "board.create", Object{"name": title, "color": "orange"}, definitions)
		if err != nil {
			return nil, err
		}
		boardID := text(object(created)["boardId"])
		for _, feed := range feeds {
			input := Object{"boardId": boardID, "feedId": rssFeedID, "patch": Object{"params": Object{"url": feed.url}}}
			if title := strings.TrimSpace(feed.title); title != "" {
				input["metadata"] = Object{"title": []string{title}}
			}
			if _, err := mutateData(&state.Data, "liveCard.create", input, definitions); err != nil {
				return nil, err
			}
		}
		return Object{"boardId": boardID, "board": boardValue(state.Data, boardID)}, nil
	})
}
