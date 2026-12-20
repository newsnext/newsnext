package server

import (
	"context"
	"net/http"
	"strings"

	"newsnext/server/internal/htmlprocessing"
	"newsnext/server/internal/requestpolicy"
)

const rssDefaultURL = "https://news.ycombinator.com/rss"
const rssFeedID = "rss:feed"

func builtinRSSFeed() Object {
	return Object{
		"id": rssFeedID, "name": "RSS Feed", "version": 2,
		"source":   Object{"title": "RSS", "category": "news", "color": "orange", "icon": "https://s3.newsnext.app/icons/rss.png"},
		"metadata": Object{"title": []any{"RSS Feed"}},
		"params":   Object{"url": Object{"type": "url", "default": rssDefaultURL, "required": true, "title": "Feed URL", "description": "The HTTP or HTTPS URL of an RSS, Atom, or JSON Feed."}},
		"network":  []any{},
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
	load, err := finalizeFeedCollection(ctx, params, result)
	if err != nil {
		return Load{}, err
	}
	load.Result, err = resolveFeedResult(ctx, builtinRSSFeed(), rssFeedID, params, load.Result)
	return load, err
}
