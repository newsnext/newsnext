package server

import (
	"bufio"
	"bytes"
	"compress/flate"
	"compress/gzip"
	"compress/zlib"
	"context"
	"errors"
	"fmt"
	"io"
	"math"
	"math/rand/v2"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"golang.org/x/net/http/httpguts"

	"newsnext/server/internal/feedvalue"
)

const loaderHTTPTimeout = 10 * time.Second

func fetchLoaderInput(ctx context.Context, address string, options Object, fetch func(*http.Request) (*http.Response, error)) ([]byte, error) {
	var body io.Reader
	contentType := ""
	if data, ok := options["json"]; ok {
		encoded, err := marshal(data)
		if err != nil {
			return nil, err
		}
		if feedvalue.TextLength(string(encoded)) > 100000 {
			return nil, errors.New("Template JSON cannot exceed 100000 characters")
		}
		body = bytes.NewReader(encoded)
		contentType = "application/json"
	} else if data, ok := options["body"].(string); ok {
		body = strings.NewReader(data)
		contentType = "text/plain;charset=UTF-8"
	}
	method := strings.ToUpper(text(options["method"]))
	// Keep the full URL for field templates, but never expose the fragment on the wire.
	address, _, _ = strings.Cut(address, "#")
	request, err := http.NewRequestWithContext(ctx, method, address, body)
	if err != nil {
		return nil, err
	}
	if body != nil && (request.Method == http.MethodGet || request.Method == http.MethodHead) {
		return nil, invalid("GET and HEAD requests cannot have a body")
	}
	request.Header.Set("Accept", "*/*")
	if contentType != "" {
		request.Header.Set("Content-Type", contentType)
	}
	for name, value := range object(options["headers"]) {
		v := strings.Trim(text(value), " \t")
		if !httpguts.ValidHeaderFieldName(name) || !httpguts.ValidHeaderFieldValue(v) {
			return nil, invalid("Invalid request header")
		}
		if !strings.EqualFold(name, "Content-Length") {
			request.Header.Set(name, v)
		}
	}
	timeout := loaderHTTPTimeout
	if value, ok := options["timeout"]; ok {
		timeout = time.Duration(number(value)) * time.Millisecond
	}
	return fetchLoaderBody(request, fetch, timeout, "Feed")
}

// GET retries re-enter the caller's scheduler and permission checks. Always
// close the previous body before waiting, including for browser transports.
func fetchLoaderBody(request *http.Request, fetch func(*http.Request) (*http.Response, error), timeout time.Duration, name string) ([]byte, error) {
	ctx := request.Context()
	for attempt := 0; ; attempt++ {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		body, delay, err := loaderHTTPAttempt(request, fetch, timeout, name, attempt)
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		if err == nil || delay < 0 || attempt == 3 || request.Method != http.MethodGet {
			return body, err
		}
		select {
		case <-time.After(delay):
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
}

func loaderHTTPAttempt(request *http.Request, fetch func(*http.Request) (*http.Response, error), timeout time.Duration, name string, attempt int) ([]byte, time.Duration, error) {
	ctx := request.Context()
	if timeout > 0 {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, timeout)
		defer cancel()
	}
	response, err := fetch(request.WithContext(ctx))
	if response != nil && response.Body != nil {
		defer response.Body.Close()
	}
	if ctx.Err() != nil {
		return nil, -1, ctx.Err()
	}
	if err != nil {
		var failure *Error
		if errors.As(err, &failure) || errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
			return nil, -1, err
		}
		return nil, loaderRetryDelay("", attempt), err
	}
	status := response.StatusCode
	if status < 200 || status >= 300 {
		delay := time.Duration(-1)
		if slices.Contains([]int{429, 500, 502, 503, 504}, status) {
			retry := ""
			if status == 429 || status == 503 {
				retry = response.Header.Get("Retry-After")
			}
			delay = loaderRetryDelay(retry, attempt)
		}
		return nil, delay, fail("HTTP_ERROR", fmt.Sprintf("%s request failed with HTTP %d", name, status))
	}
	if response.Body == nil || status == http.StatusNoContent || status == http.StatusResetContent || request.Method == http.MethodHead {
		return nil, -1, nil
	}
	reader := response.Body
	if !response.Uncompressed {
		// Setting Accept-Encoding explicitly disables the transport's gzip decoder.
		decoded, err := loaderContentDecoder(response)
		if err != nil {
			return nil, -1, err
		}
		if decoded != nil {
			defer decoded.Close()
			reader = decoded
		}
	}
	body, err := io.ReadAll(io.LimitReader(reader, (16<<20)+1))
	if err != nil {
		return nil, -1, err
	}
	if len(body) > 16<<20 {
		if name == "RSS" {
			return nil, -1, errors.New("RSS feed exceeds 16 MiB")
		}
		return nil, -1, errors.New("Feed response exceeds 16 MiB")
	}
	return body, -1, ctx.Err()
}

func loaderContentDecoder(response *http.Response) (io.ReadCloser, error) {
	switch strings.ToLower(strings.TrimSpace(response.Header.Get("Content-Encoding"))) {
	case "gzip", "x-gzip":
		return gzip.NewReader(response.Body)
	case "deflate":
		// Accept both zlib-wrapped and raw DEFLATE bodies, as fetch does.
		reader := bufio.NewReader(response.Body)
		if h, err := reader.Peek(2); err == nil && h[0]&15 == 8 && h[0]>>4 <= 7 && (uint16(h[0])<<8|uint16(h[1]))%31 == 0 {
			return zlib.NewReader(reader)
		}
		return flate.NewReader(reader), nil
	}
	return nil, nil
}

func loaderRetryDelay(value string, attempt int) time.Duration {
	if value != "" {
		if seconds, err := strconv.ParseFloat(value, 64); err == nil && !math.IsNaN(seconds) && !math.IsInf(seconds, 0) {
			return time.Duration(max(0, min(seconds, 10)) * float64(time.Second))
		}
		if deadline, err := http.ParseTime(value); err == nil {
			return max(0, min(time.Until(deadline), loaderHTTPTimeout))
		}
	}
	return rand.N((300 * time.Millisecond) << attempt)
}
