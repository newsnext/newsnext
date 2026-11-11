package server

import (
	"context"
	"errors"
	"fmt"
	"io"
	"math"
	"math/rand/v2"
	"net/http"
	"slices"
	"strconv"
	"time"

	"newsnext/server/internal/htmlprocessing"
)

const rssFeedID = "rss:feed"

func builtinRSSFeed() Object {
	return Object{
		"id": rssFeedID, "version": 1, "transport": "native",
		"source":       Object{"title": "RSS", "category": "news", "color": "orange", "icon": "https://s3.newsnext.app/icons/rss.png"},
		"metadata":     Object{"title": []any{"RSS Feed"}},
		"params":       Object{"url": Object{"type": "url", "default": "", "required": true, "title": "Feed URL", "description": "The HTTP or HTTPS URL of an RSS, Atom, or JSON Feed."}},
		"capabilities": Object{"network": []any{"*"}, "cookies": []any{}},
	}
}

// Built-in RSS uses native HTTP without the Source hostname scheduler.
// It never loads a Source definition or enters the script runtime.
func (s *Server) executeBuiltinRSS(ctx context.Context, params Object, traces *fetchDiagnostics) (Load, error) {
	var result Object
	var baseURL string
	for attempt := 0; ; attempt++ {
		fetched, err := s.fetchBuiltinRSS(ctx, text(params["url"]), traces)
		if err == nil {
			result, baseURL = fetched.result, fetched.baseURL
			break
		}
		if ctx.Err() != nil {
			return Load{}, ctx.Err()
		}
		if !fetched.retry || attempt == 3 {
			return Load{}, err
		}
		delay := fetched.delay
		if delay < 0 {
			delay = time.Duration(float64(300*time.Millisecond) * math.Pow(2, float64(attempt)) * rand.Float64())
		}
		timer := time.NewTimer(delay)
		select {
		case <-timer.C:
		case <-ctx.Done():
			timer.Stop()
			return Load{}, ctx.Err()
		}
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
	timestamp := now()
	load, err := finalizeFeedCollection(ctx, Object{"params": params, "result": result, "baseUrl": baseURL, "fetchedAt": timestamp, "loadedAt": timestamp})
	if err != nil {
		return Load{}, err
	}
	load.Result, err = resolveFeedResult(ctx, builtinRSSFeed(), rssFeedID, params, load.Result)
	return load, err
}

type rssFetchAttempt struct {
	result  Object
	baseURL string
	retry   bool
	delay   time.Duration
}

func (s *Server) fetchBuiltinRSS(ctx context.Context, address string, traces *fetchDiagnostics) (rssFetchAttempt, error) {
	attempt, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	request, err := http.NewRequestWithContext(attempt, http.MethodGet, address, nil)
	if err != nil {
		return rssFetchAttempt{}, err
	}
	response, err := traceFetch(request, "native", "", traces, s.rssClient.Do)
	if err != nil {
		var failure *Error
		return rssFetchAttempt{retry: attempt.Err() == nil && !errors.As(err, &failure), delay: -1}, err
	}
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		retry := slices.Contains([]int{429, 500, 502, 503, 504}, response.StatusCode)
		delay := time.Duration(-1)
		if response.StatusCode == 429 || response.StatusCode == 503 {
			if value := response.Header.Get("Retry-After"); value != "" {
				if seconds, err := strconv.ParseFloat(value, 64); err == nil && !math.IsNaN(seconds) && !math.IsInf(seconds, 0) {
					delay = time.Duration(max(0, min(seconds, 10)) * float64(time.Second))
				} else if deadline, err := http.ParseTime(value); err == nil {
					delay = max(0, min(time.Until(deadline), 10*time.Second))
				}
			}
		}
		return rssFetchAttempt{retry: retry, delay: delay}, fail("HTTP_ERROR", fmt.Sprintf("RSS request failed with HTTP %d", response.StatusCode))
	}
	body, err := io.ReadAll(io.LimitReader(response.Body, (16<<20)+1))
	if err != nil {
		return rssFetchAttempt{}, err
	}
	if len(body) > 16<<20 {
		return rssFetchAttempt{}, errors.New("RSS feed exceeds 16 MiB")
	}
	parsed, err := parseRSS(ctx, body)
	if err != nil {
		return rssFetchAttempt{}, err
	}
	result := object(parsed)
	if len(array(result["items"])) == 0 {
		return rssFetchAttempt{}, errors.New("Cannot fetch RSS data")
	}
	return rssFetchAttempt{result: result, baseURL: response.Request.URL.String()}, nil
}
