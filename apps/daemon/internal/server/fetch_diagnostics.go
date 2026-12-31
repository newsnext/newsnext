package server

import (
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"net/url"
	"sync"
	"syscall"
	"time"
)

type requestTimingKey struct{}

type fetchDiagnostics struct {
	mu      sync.Mutex
	entries []Object
}

func (d *fetchDiagnostics) snapshot() []Object {
	d.mu.Lock()
	defer d.mu.Unlock()
	result := make([]Object, len(d.entries))
	for i, entry := range d.entries {
		result[i] = clone(entry)
	}
	return result
}

func (d *fetchDiagnostics) failure(err error) error {
	failure := *errorValue(err)
	failure.Diagnostics = d.snapshot()
	return &failure
}

func diagnosticURL(address string) string {
	u, err := url.Parse(address)
	if err != nil {
		return ""
	}
	u.User = nil
	u.Fragment = ""
	q := u.Query()
	for key := range q {
		q.Set(key, "[redacted]")
	}
	u.RawQuery = q.Encode()
	return u.String()
}

type diagnosticBody struct {
	io.ReadCloser
	mu     sync.Mutex
	bytes  int64
	once   sync.Once
	finish func(int64, bool, error)
}

func (b *diagnosticBody) done(complete bool, err error) {
	b.once.Do(func() { b.mu.Lock(); n := b.bytes; b.mu.Unlock(); b.finish(n, complete, err) })
}
func (b *diagnosticBody) Read(p []byte) (int, error) {
	n, err := b.ReadCloser.Read(p)
	b.mu.Lock()
	b.bytes += int64(n)
	b.mu.Unlock()
	if err != nil {
		b.done(err == io.EOF, err)
	}
	return n, err
}
func (b *diagnosticBody) Close() error { err := b.ReadCloser.Close(); b.done(false, err); return err }
func traceFetch(request *http.Request, transport, connectionID string, d *fetchDiagnostics, fetch func(*http.Request) (*http.Response, error)) (*http.Response, error) {
	if d == nil {
		return fetch(request)
	}
	started := time.Now()
	trace := Object{"stage": "connection", "transport": transport, "request": Object{"method": request.Method, "url": diagnosticURL(request.URL.String())}, "bytes": 0, "complete": false}
	if connectionID != "" {
		trace["browserConnectionId"] = connectionID
	}
	d.mu.Lock()
	if len(d.entries) < 100 {
		d.entries = append(d.entries, trace)
	}
	d.mu.Unlock()
	request = request.WithContext(context.WithValue(request.Context(), requestTimingKey{}, func(stage string) {
		d.mu.Lock()
		defer d.mu.Unlock()
		trace["stage"] = stage
		if stage == "request" {
			trace["queueMs"] = time.Since(started).Milliseconds()
		}
	}))
	response, err := fetch(request)
	d.mu.Lock()
	trace["headersMs"] = time.Since(started).Milliseconds()
	d.mu.Unlock()
	finish := func(n int64, complete bool, err error) {
		d.mu.Lock()
		defer d.mu.Unlock()
		trace["durationMs"] = time.Since(started).Milliseconds()
		trace["bytes"] = n
		trace["complete"] = complete
		trace["stage"] = "closed"
		if complete {
			trace["stage"] = "complete"
		}
		if err != nil && err != io.EOF {
			trace["stage"] = "error"
			trace["error"] = Object{"code": errorValue(err).Code, "message": "HTTP request did not complete"}
		}
	}
	if err != nil {
		finish(0, false, err)
		return nil, err
	}
	// Record only useful response headers; cookies, authorization and bodies stay private.
	headers := [][2]string{}
	for _, name := range []string{"Content-Type", "Content-Length", "Retry-After"} {
		if value := response.Header.Get(name); value != "" {
			headers = append(headers, [2]string{name, value})
		}
	}
	d.mu.Lock()
	trace["stage"] = "body"
	trace["response"] = Object{"status": response.StatusCode, "url": diagnosticURL(response.Request.URL.String()), "headers": headers}
	d.mu.Unlock()
	response.Body = &diagnosticBody{ReadCloser: response.Body, finish: finish}
	return response, nil
}

// Log only the socket error. An enclosing URL error may include query secrets.
func (s *Server) logConnectionReset(err error) {
	var op *net.OpError
	if s.logs != nil && errors.Is(err, syscall.ECONNRESET) && errors.As(err, &op) {
		s.logs.write("warn", "newsnext::network", op.Error())
	}
}
