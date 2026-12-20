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
	"net/http"
	"strings"
	"time"

	"golang.org/x/net/http/httpguts"

	"newsnext/server/internal/feedvalue"
	"newsnext/server/internal/requestpolicy"
)

func fetchLoaderInput(ctx context.Context, address string, options Object, fetch requestpolicy.Fetch) ([]byte, error) {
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
	policy := requestpolicy.Options{Timeout: requestpolicy.DefaultTimeout}
	if value, ok := options["timeout"]; ok {
		policy.Timeout = time.Duration(number(value)) * time.Millisecond
	}
	if value, ok := options["retry"]; ok {
		if err := checkInteger(value, 0, requestpolicy.MaxRetries); err != nil {
			return nil, err
		}
		retry := int(number(value))
		policy.Retry = &retry
	}
	return fetchLoaderBody(request, fetch, policy, "Feed")
}

func fetchLoaderBody(request *http.Request, fetch requestpolicy.Fetch, policy requestpolicy.Options, name string) ([]byte, error) {
	response, err := fetch(request, policy)
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()
	status := response.StatusCode
	if status < 200 || status >= 300 {
		return nil, fail("HTTP_ERROR", fmt.Sprintf("%s request failed with HTTP %d", name, status))
	}
	if response.Body == http.NoBody || status == http.StatusNoContent || status == http.StatusResetContent || request.Method == http.MethodHead {
		return nil, nil
	}
	reader := response.Body
	if !response.Uncompressed {
		// Setting Accept-Encoding explicitly disables the transport's gzip decoder.
		decoded, err := loaderContentDecoder(response)
		if err != nil {
			return nil, err
		}
		if decoded != nil {
			defer decoded.Close()
			reader = decoded
		}
	}
	body, err := io.ReadAll(io.LimitReader(reader, (16<<20)+1))
	if err != nil {
		return nil, err
	}
	if len(body) > 16<<20 {
		if name == "RSS" {
			return nil, errors.New("RSS feed exceeds 16 MiB")
		}
		return nil, errors.New("Feed response exceeds 16 MiB")
	}
	return body, request.Context().Err()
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
