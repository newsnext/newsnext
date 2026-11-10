package server

import (
	"context"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

const nativeImageTimeout = 5 * time.Second
const nativeImageRetryDelay = 10 * time.Second

var imageRequestPolicy = requestPolicy{concurrency: 6}

type imageFallbackError struct{ error }

func (e *imageFallbackError) Unwrap() error { return e.error }

func validateImageURL(address string) error {
	parsed, err := url.Parse(address)
	if err != nil || parsed.User != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Hostname() == "" || len(address) > 8192 {
		return invalid("Invalid image URL")
	}
	return nil
}
func checkImageRedirect(request *http.Request, via []*http.Request) error {
	if len(via) >= 10 {
		return invalid("Too many image redirects")
	}
	return validateImageURL(request.URL.String())
}

func (s *Server) image(response http.ResponseWriter, request *http.Request, address, feedID string) error {
	if err := validateImageURL(address); err != nil {
		return err
	}
	if feedID != "" {
		source, key, qualified := strings.Cut(feedID, ":")
		if !qualified || source == "" || key == "" || len(feedID) > 512 {
			return invalid("Invalid image Feed ID")
		}
	}
	ctx, cancel := context.WithTimeout(request.Context(), imageTimeout)
	defer cancel()
	result, err := s.images.load(ctx, s.ctx, "native:"+address, func(shared context.Context) (imageResult, error) {
		attempt, cancel := context.WithTimeout(shared, nativeImageTimeout)
		defer cancel()
		result, err := fetchImage(attempt, address, s.imageClient.Do)
		var retry *imageFallbackError
		if errors.As(err, &retry) && shared.Err() == nil {
			// Briefly reuse native failures so repeated protected images go straight
			// to the browser cache instead of repeating a rejected HTTP request.
			result.expires = time.Now().Add(nativeImageRetryDelay)
		}
		return result, err
	})
	transport := "daemon"
	var retry *imageFallbackError
	if errors.As(err, &retry) && ctx.Err() == nil {
		result, err = s.browserImage(ctx, address, feedID)
		transport = "browser"
	}
	if err != nil {
		return err
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	response.Header().Set("Content-Type", result.kind)
	response.Header().Set("Content-Security-Policy", "sandbox; default-src 'none'")
	response.Header().Set("Cache-Control", "no-store")
	response.Header().Set("X-NewsNext-Image-Transport", transport)
	response.Header().Set("Access-Control-Expose-Headers", "X-NewsNext-Image-Transport")
	response.Header().Set("Content-Length", strconv.Itoa(len(result.body)))
	_, err = response.Write(result.body)
	return err
}

func (s *Server) browserImage(ctx context.Context, address, feedID string) (imageResult, error) {
	lease := s.browsers.Capture()
	if err := s.browsers.Assert(lease); err != nil {
		return imageResult{}, err
	}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	stop := context.AfterFunc(lease.Context, cancel)
	defer stop()
	if feedID != "" {
		// Feed identity supplies optional DNR rules, never image authorization.
		if _, err := s.catalog.ResolveFeed(ctx, feedID); err != nil {
			return imageResult{}, err
		}
	}
	plan := s.catalog.RequestRules()
	key := fingerprint("browser-image", []string{address, lease.ID, lease.Revision, plan.revision})
	result, err := s.images.load(ctx, lease.Context, key, func(shared context.Context) (imageResult, error) {
		shared, cancel := context.WithCancel(shared)
		defer cancel()
		stop := context.AfterFunc(s.ctx, cancel)
		defer stop()
		return fetchImage(shared, address, func(request *http.Request) (*http.Response, error) {
			return s.browsers.fetch(request, lease, s.imageQueue, &plan)
		})
	})
	if err != nil {
		return imageResult{}, err
	}
	if err := s.browsers.Assert(lease); err != nil {
		return imageResult{}, err
	}
	return result, nil
}

func fetchImage(ctx context.Context, address string, fetch func(*http.Request) (*http.Response, error)) (imageResult, error) {
	request, err := http.NewRequestWithContext(ctx, "GET", address, nil)
	if err != nil {
		return imageResult{}, err
	}
	request.Header.Set("Accept", "image/*")
	result, err := fetch(request)
	if err != nil {
		var structured *Error
		if errors.As(err, &structured) {
			return imageResult{}, err
		}
		return imageResult{}, &imageFallbackError{err}
	}
	defer result.Body.Close()
	if result.StatusCode < 200 || result.StatusCode >= 300 {
		return imageResult{}, &imageFallbackError{fmt.Errorf("Image request returned %d", result.StatusCode)}
	}
	kind, _, _ := mime.ParseMediaType(result.Header.Get("Content-Type"))
	if !strings.HasPrefix(kind, "image/") {
		return imageResult{}, &imageFallbackError{errors.New("Resource is not an image")}
	}
	body, err := io.ReadAll(io.LimitReader(result.Body, (16<<20)+1))
	if err != nil {
		return imageResult{}, &imageFallbackError{err}
	}
	if len(body) > 16<<20 {
		return imageResult{}, invalid("Image exceeds size limit")
	}
	expires := time.Now().Add(imageCacheTTL)
	for _, directive := range strings.Split(strings.ToLower(result.Header.Get("Cache-Control")), ",") {
		directive = strings.TrimSpace(directive)
		if directive == "no-store" || directive == "no-cache" {
			expires = time.Time{}
			break
		}
		if value, ok := strings.CutPrefix(directive, "max-age="); ok {
			seconds, err := strconv.ParseInt(strings.Trim(value, `"`), 10, 64)
			if err == nil && seconds < int64(imageCacheTTL/time.Second) {
				expires = time.Now().Add(time.Duration(max(seconds, 0)) * time.Second)
			}
		}
	}
	return imageResult{body: body, kind: kind, expires: expires}, nil
}
