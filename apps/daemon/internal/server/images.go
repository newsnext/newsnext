package server

import (
	"cmp"
	"context"
	"fmt"
	"io"
	"mime"
	"net/http"
	"strconv"
	"strings"
	"time"
)

const nativeImageTimeout = 5 * time.Second

var imageRequestPolicy = requestPolicy{concurrency: 6}

func (s *Server) image(response http.ResponseWriter, request *http.Request, address, feedID, connectionID string) error {
	result, transport, err := s.loadImage(request.Context(), address, feedID, connectionID)
	if err != nil {
		return err
	}
	response.Header().Set("Content-Type", result.kind)
	response.Header().Set("Content-Security-Policy", "sandbox; default-src 'none'")
	response.Header().Set("Cache-Control", "no-store")
	response.Header().Set("X-NewsNext-Image-Transport", transport)
	if remaining := time.Until(result.expires).Milliseconds(); remaining > 0 {
		response.Header().Set("X-NewsNext-Image-Cache-Ms", strconv.FormatInt(remaining, 10))
	}
	response.Header().Set("Access-Control-Expose-Headers", "X-NewsNext-Image-Transport, X-NewsNext-Image-Cache-Ms")
	response.Header().Set("Content-Length", strconv.Itoa(len(result.body)))
	_, err = response.Write(result.body)
	return err
}

func (s *Server) loadImage(ctx context.Context, address, feedID, connectionID string) (imageResult, string, error) {
	if len(address) > 8192 {
		return imageResult{}, "", invalid("Invalid image URL")
	}
	parsed, err := parseNetworkURL(address)
	if err != nil {
		return imageResult{}, "", err
	}
	ctx, cancel := context.WithTimeout(ctx, imageTimeout)
	defer cancel()

	rule := &feedNetworkRule{}
	if feedID != "" {
		source, key, qualified := strings.Cut(feedID, ":")
		if !qualified || source == "" || key == "" || len(feedID) > 512 {
			return imageResult{}, "", invalid("Invalid image Feed ID")
		}
		execution, err := s.resolveFeedExecution(ctx, feedID)
		if err != nil {
			return imageResult{}, "", err
		}
		if execution == nil {
			return imageResult{}, "", fail("FEED_NOT_FOUND", "Feed is unavailable")
		}
		if execution.plan != nil {
			matched, err := matchFeedNetwork(execution.plan.imageProxy, http.MethodGet, parsed)
			if err != nil {
				return imageResult{}, "", err
			}
			if matched != nil {
				rule = matched
			}
		}
	}

	transport := cmp.Or(rule.Transport, networkDirect)
	lifetime := s.ctx
	keyParts := []any{address, transport, rule.Context, rule.Credentials, rule.Headers}
	var lease *BrowserLease
	if rule.usesBrowser() {
		lease = s.browsers.Capture(connectionID)
		if err := s.browsers.Assert(lease); err != nil {
			return imageResult{}, "", err
		}
		lifetime = lease.Context
		keyParts = append(keyParts, lease.ID, lease.Revision)
	}

	fetch := func(shared context.Context) (imageResult, error) {
		if lease == nil {
			var stop context.CancelFunc
			shared, stop = context.WithTimeout(shared, nativeImageTimeout)
			defer stop()
		}
		return fetchImage(shared, address, func(request *http.Request) (*http.Response, error) {
			for name, value := range rule.Headers {
				request.Header.Set(name, value)
			}
			return s.sendNetworkRequest(request, rule, lease, s.imageTransport, s.imageQueue, nil)
		})
	}
	var result imageResult
	if rule.Credentials == "include" {
		result, err = s.images.loadUncached(ctx, fetch)
	} else {
		result, err = s.images.load(ctx, lifetime, fingerprint("image", keyParts), fetch)
	}
	if err != nil {
		return imageResult{}, "", err
	}
	if lease != nil {
		if err := s.browsers.Assert(lease); err != nil {
			return imageResult{}, "", err
		}
	}
	return result, transport, ctx.Err()
}

func fetchImage(ctx context.Context, address string, fetch func(*http.Request) (*http.Response, error)) (imageResult, error) {
	request, err := http.NewRequestWithContext(ctx, "GET", address, nil)
	if err != nil {
		return imageResult{}, err
	}
	request.Header.Set("Accept", "image/*")
	result, err := fetch(request)
	if err != nil {
		return imageResult{}, err
	}
	defer result.Body.Close()
	if result.StatusCode < 200 || result.StatusCode >= 300 {
		return imageResult{}, fmt.Errorf("Image request returned %d", result.StatusCode)
	}
	kind, _, _ := mime.ParseMediaType(result.Header.Get("Content-Type"))
	if !strings.HasPrefix(kind, "image/") {
		return imageResult{}, invalid("Resource is not an image")
	}
	body, err := io.ReadAll(io.LimitReader(result.Body, (16<<20)+1))
	if err != nil {
		return imageResult{}, err
	}
	if len(body) > 16<<20 {
		return imageResult{}, invalid("Image exceeds size limit")
	}
	return imageResult{body: body, kind: kind, expires: imageCacheExpiry(result.Header)}, nil
}

func imageCacheExpiry(header http.Header) time.Time {
	for _, value := range header.Values("Vary") {
		for field := range strings.SplitSeq(strings.ToLower(value), ",") {
			// Accept is fixed or part of the rule action. HTTP clients decode content encodings.
			switch strings.TrimSpace(field) {
			case "", "accept", "accept-encoding":
			default:
				return time.Time{}
			}
		}
	}
	ttlSeconds := int64(imageCacheTTL / time.Second)
	age, _ := strconv.ParseInt(strings.TrimSpace(header.Get("Age")), 10, 64)
	for _, value := range header.Values("Cache-Control") {
		for directive := range strings.SplitSeq(strings.ToLower(value), ",") {
			name, arg, _ := strings.Cut(directive, "=")
			switch strings.TrimSpace(name) {
			case "no-store", "no-cache", "private":
				return time.Time{}
			case "max-age", "s-maxage":
				seconds, err := strconv.ParseInt(strings.Trim(strings.TrimSpace(arg), `"`), 10, 64)
				if err != nil || seconds <= max(age, 0) {
					return time.Time{}
				}
				ttlSeconds = min(ttlSeconds, seconds-max(age, 0))
			}
		}
	}
	return time.Now().Add(time.Duration(ttlSeconds) * time.Second)
}
