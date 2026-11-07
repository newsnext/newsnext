package server

import (
	"context"
	"encoding/json"
	"encoding/xml"
	"fmt"
	"io"
	"net/url"
	"strings"
	"time"
)

func readSubscription(href string) (Object, error) {
	if !strings.HasPrefix(href, "/") || strings.HasPrefix(href, "//") || strings.ContainsAny(href, "\\\x00\r\n") {
		return nil, invalid("Invalid local subscription route")
	}
	parsed, err := url.Parse(href)
	if err != nil || parsed.IsAbs() || parsed.Host != "" {
		return nil, invalid("Invalid local subscription route")
	}
	rss := parsed.Path == "/rss" || parsed.Path == "/rss/"
	query := parsed.RawQuery
	if strings.HasPrefix(query, "/?") {
		query = query[2:]
	}
	values, err := url.ParseQuery(query)
	if err != nil {
		return Object{"message": "The RSS feed URL is invalid."}, nil
	}
	if !rss && (parsed.Path != "/" || !values.Has("add_feed")) {
		return nil, invalid("Invalid subscription route")
	}
	value := strings.TrimSpace(values.Get("add_feed"))
	if value == "" {
		return Object{"message": "No RSS feed URL was provided."}, nil
	}
	feed, err := url.Parse(value)
	if err != nil || feed.Host == "" || feed.User != nil || len(value) > 8192 {
		return Object{"message": "The RSS feed URL is invalid."}, nil
	}
	if feed.Scheme != "http" && feed.Scheme != "https" {
		return Object{"message": "The RSS feed URL must use HTTP or HTTPS."}, nil
	}
	return Object{"feedUrl": feed.String()}, nil
}
func (s *Server) openRadar(input Object) error {
	if s.Config.OnOpenRadar == nil {
		return fail("DESKTOP_UNAVAILABLE", "Open NewsNext to use Radar")
	}
	w := s.web
	if w == nil {
		return fail("DAEMON_STOPPING", "NewsNext Server is starting")
	}
	w.radarMu.Lock()
	defer w.radarMu.Unlock()
	value, err := token()
	if err != nil {
		return err
	}
	w.mu.Lock()
	if w.radarToken != "" {
		if session := w.sessions[w.radarToken]; session != nil {
			session.ExpiresAt = 0
		}
		delete(w.sessions, w.radarToken)
	}
	w.radarToken = value
	w.sessions[value] = &webSession{ExpiresAt: now() + 5*60000, LocalOnly: true, Radar: clone(input)}
	port := w.port
	w.mu.Unlock()
	connection := RadarConnection{Backend: fmt.Sprintf("http://127.0.0.1:%d", port), Token: value}
	if err := s.Config.OnOpenRadar(connection); err != nil {
		w.mu.Lock()
		delete(w.sessions, value)
		if w.radarToken == value {
			w.radarToken = ""
		}
		w.mu.Unlock()
		return err
	}
	return nil
}
func (s *Server) radarScript(ctx context.Context, input Object) (json.RawMessage, error) {
	input["feeds"] = sortedFeeds(s.catalog.Feeds())
	result, err := s.engine.Run(ctx, "radar", input, s.Config.Root, s.scriptHost(), nil, parseXML)
	return result.Value, scriptError(err)
}
func (s *Server) radarCount(input Object) (any, error) {
	if s.catalog.SourceCount() == 0 {
		return Object{"count": 0}, nil
	}
	ctx, cancel := context.WithTimeout(s.ctx, 5*time.Second)
	defer cancel()
	result, err := s.radarPlan(ctx, Object{"url": input["url"], "title": input["title"]})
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
	if subscription := object(input["subscription"]); len(subscription) > 0 {
		if message := text(subscription["message"]); message != "" {
			return nil, invalid(message)
		}
		feed, err := s.catalog.ResolveFeed(ctx, "rss:feed")
		if err != nil {
			return nil, err
		}
		if feed == nil {
			return nil, fail("FEED_NOT_FOUND", "RSS Feed is unavailable")
		}
		address := text(subscription["feedUrl"])
		normalized, _, _ := strings.Cut(address, "#")
		return []any{Object{"id": "rss:" + normalized, "ruleId": "rss-subscription", "kind": "rss", "feedId": "rss:feed", "feed": feed, "patch": Object{"params": Object{"url": normalized}, "metadata": Object{"url": address}}}}, nil
	}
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
	delete(params, "count")
	params["tabId"], params["url"], params["title"] = input["tabId"], input["url"], input["title"]
	page, err := s.browsers.Execute(ctx, Object{"name": "browser.radar", "input": params}, nil, text(input["browserId"]))
	if err != nil {
		return nil, err
	}
	values := Object{}
	if err := json.Unmarshal(page, &values); err != nil {
		return nil, err
	}
	for key, value := range values {
		context[key] = value
	}
	return s.radarScript(ctx, Object{"context": context})
}
func (s *Server) importOPML(ctx context.Context, body string) (any, error) {
	if len(body) > 16<<20 {
		return nil, invalid("OPML exceeds size limit")
	}
	feed, err := s.catalog.ResolveFeed(ctx, "rss:feed")
	if err != nil {
		return nil, err
	}
	if feed == nil {
		return nil, fail("FEED_NOT_FOUND", "RSS Feed is unavailable")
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
	return s.workspace.Mutate(func(state *workspaceFile) (any, error) {
		created, err := mutateData(&state.Data, "board.create", Object{"name": title, "color": "orange"}, s.catalog.Feeds())
		if err != nil {
			return nil, err
		}
		boardID := text(object(created)["boardId"])
		for _, feed := range feeds {
			patch := Object{"params": Object{"url": feed.url}}
			if feed.title != "" {

			}
			if _, err := mutateData(&state.Data, "liveCard.create", Object{"boardId": boardID, "feedId": "rss:feed", "initialMetadata": Object{"title": []string{feed.title}}, "patch": patch}, s.catalog.Feeds()); err != nil {
				return nil, err
			}
		}
		return Object{"boardId": boardID, "board": boardValue(state.Data, boardID)}, nil
	})
}
