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
func (s *Server) openRadar(input Object) (Object, error) {
	w := s.web
	if w == nil {
		return nil, fail("DAEMON_STOPPING", "NewsNext Server is starting")
	}
	w.mu.Lock()
	desktop := w.desktopRadar
	delivery, err := w.prepareRadarLocked(input)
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

func (w *webServer) prepareRadarLocked(input Object) (radarDelivery, error) {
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
	w.radar[ticket] = radarSession{expiresAt: current + (5 * time.Minute).Milliseconds(), input: input, origin: origin}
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

	result, err := w.app.radar(ctx, session.input)
	w.mu.Lock()
	if err == nil || session.expiresAt <= now() {
		delete(w.radar, ticket)
	} else {
		session.active = false
		w.radar[ticket] = session
	}
	w.mu.Unlock()
	return result, err
}

func (s *Server) radarScript(ctx context.Context, input Object) (json.RawMessage, error) {
	input["feeds"] = sortedFeeds(s.catalog.Feeds())
	result, err := s.engine.Run(ctx, "radar", input, s.Config.Root, s.scriptHost(), nil)
	return result.Value, scriptError(err)
}
func (s *Server) radarCount(ctx context.Context, input Object) (any, error) {
	if s.catalog.SourceCount() == 0 {
		return Object{"count": 0}, nil
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	result, err := s.radarPlan(ctx, Object{"url": input["url"]})
	if err != nil {
		return nil, err
	}
	var plan Object
	if err := json.Unmarshal(result, &plan); err != nil {
		return nil, err
	}
	return Object{"count": plan["count"]}, nil
}
func (s *Server) radar(ctx context.Context, input Object) (any, error) {
	if s.catalog.SourceCount() == 0 {
		return []any{}, nil
	}
	context := Object{"url": input["url"], "title": input["title"]}
	inspection, err := s.radarPlan(ctx, context)
	if err != nil {
		return nil, err
	}
	params := Object{}
	if err := json.Unmarshal(inspection, &params); err != nil {
		return nil, err
	}
	if len(array(params["pageParams"])) == 0 && len(array(params["pageQueries"])) == 0 {
		return s.radarScript(ctx, Object{"context": context})
	}
	delete(params, "count")
	params["tabId"], params["url"] = input["tabId"], input["url"]
	page, err := s.browsers.Execute(ctx, Object{"name": "browser.radar", "input": params}, nil, text(input["browserId"]))
	if err != nil {
		return nil, err
	}
	values := Object{}
	if err := json.Unmarshal(page, &values); err != nil {
		return nil, err
	}
	context["pageParamValues"] = values["pageParamValues"]
	context["pageSelections"] = values["pageSelections"]
	return s.radarScript(ctx, Object{"context": context})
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
