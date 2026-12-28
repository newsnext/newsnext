package server

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"strings"

	"github.com/MoeForge/moego/json"
	"github.com/MoeForge/moego/ojson"

	"newsnext/server/internal/htmlprocessing"
	"newsnext/server/internal/requestpolicy"
)

const rssDefaultURL = "https://news.ycombinator.com/rss"
const rssFeedID = "rss:feed"

func builtinRSSFeed() Object {
	return Object{
		"id": rssFeedID, "name": "RSS Feed", "version": 3,
		"source":   Object{"title": "RSS", "category": "news", "color": "orange", "icon": "https://s3.newsnext.app/icons/rss.png"},
		"metadata": Object{"title": []any{"RSS Feed"}},
		"params": Object{
			"url": Object{"type": "url", "default": rssDefaultURL, "required": true, "title": "Feed URL", "description": "The HTTP or HTTPS URL of an RSS, Atom, or JSON Feed."},
			"type": Object{"type": "select", "title": "Feed type", "default": "auto", "values": []any{
				Object{"value": "auto", "label": "Automatic"}, Object{"value": "timeline", "label": "Timeline"},
				Object{"value": "ranking", "label": "Ranking"}, Object{"value": "list", "label": "List"},
			}},
		},
		"network": []any{},
	}
}

// Unmatched subscriptions use native HTTP without the Source hostname scheduler.
// RSS collection never loads a Source definition or enters the script runtime.
func (s *Server) executeBuiltinRSS(ctx context.Context, params Object, rule *feedNetworkRule, lease *BrowserLease, traces *fetchDiagnostics) (Load, error) {
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, text(params["url"]), nil)
	if err != nil {
		return Load{}, err
	}
	fetch := requestpolicy.Standard(func(request *http.Request) (*http.Response, error) {
		if rule != nil {
			return s.sendNetworkRequest(request, rule, lease, s.rssClient.Transport, s.networkQueue, traces)
		}
		response, err := traceFetch(request, networkDirect, "", traces, s.rssClient.Do)
		if err != nil {
			s.logConnectionReset(err)
		}
		return response, err
	})
	body, err := fetchLoaderBody(request, fetch, requestpolicy.Options{Timeout: requestpolicy.DefaultTimeout}, "RSS")
	if err != nil {
		return Load{}, err
	}
	// Some forums also label plain-text errors and valid XML as text/html.
	if rule != nil && rule.Credentials == "include" && strings.HasPrefix(http.DetectContentType(body), "text/html") {
		return Load{}, &Error{Code: "FEED_LOGIN_REQUIRED", Message: "Sign in to the source website", LoginURL: networkOrigin(request.URL) + "/"}
	}
	result, err := parseLoaderRSS(ctx, body)
	if err != nil {
		return Load{}, err
	}
	for _, value := range array(result["items"]) {
		item := object(value)
		content := object(item["content"])
		if html, ok := content["html"].(string); ok {
			var itemURL *string
			if address, ok := item["url"].(string); ok {
				itemURL = &address
			}
			markdown, err := htmlprocessing.Markdown(ctx, html, itemURL)
			if err != nil {
				return Load{}, err
			}
			content["markdown"] = markdown
			delete(content, "html")
		}
	}
	return finalizeFeedCollection(ctx, builtinRSSFeed(), params, result)
}

// Only Auto consults a saved choice. Manual modes have separate datasets.
func (s *Server) resolveRSS(ctx context.Context, scope string, load Load, previous *cardSnapshot) (Load, error) {
	kind := text(load.Params["type"])
	if kind == "auto" && previous != nil {
		kind = text(previous.Result.Metadata["type"])
	}
	if kind == "auto" {
		err := s.database.history.QueryRowContext(ctx, `SELECT o.kind FROM history_datasets d
			JOIN history_observations o ON o.dataset_id=d.dataset_key
			WHERE d.worker_id=? AND d.feed_id=? AND d.feed_version=? AND d.params_json=?
			ORDER BY o.observed_at DESC LIMIT 1`, scope, rssFeedID, load.Result.Feed["version"], canonical(load.Params)).Scan(&kind)
		if errors.Is(err, sql.ErrNoRows) {
			kind = inferRSSType(load.Result.Items)
		} else if err != nil {
			return Load{}, err
		}
	}
	// The same immutable response can serve several modes concurrently.
	load.Result.Metadata = mergeFeedMetadata(load.Result.Metadata, Object{"type": kind})
	load.Result.Items = selectFeedItems(load.Result.Items, kind)
	return load, nil
}

// Require dates on at least 80% of rows. Among the dated entries, at least
// 90% of consecutive pairs must be newest first. Ties stay in order.
func inferRSSType(items []json.RawMessage) string {
	dated, jumps := 0, 0
	var previous float64
	for _, item := range items {
		ts := ojson.GetBytesNoCopy(item, "publishedAt")
		if ts.Type != ojson.Number {
			continue
		}
		if dated > 0 && ts.Num > previous {
			jumps++
		}
		dated++
		previous = ts.Num
	}
	if dated > 0 && dated*5 >= len(items)*4 && jumps*10 <= dated-1 {
		return "timeline"
	}
	return "list"
}
