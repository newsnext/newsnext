package server

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

type sdkFetchTicket struct {
	input     Object
	lease     *BrowserLease
	expiresAt int64
}

func (w *webServer) connectFetch(input Object) (any, error) {
	if err := validateBrowserFetch(input); err != nil {
		return nil, err
	}
	credential, err := token()
	if err != nil {
		return nil, err
	}
	lease := w.app.browsers.Capture()
	if err := w.app.browsers.Assert(lease); err != nil {
		return nil, err
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.fetchTickets == nil {
		w.fetchTickets = map[string]sdkFetchTicket{}
	}
	for key, ticket := range w.fetchTickets {
		if ticket.expiresAt < now() {
			delete(w.fetchTickets, key)
		}
	}
	if len(w.fetchTickets) >= 64 {
		return nil, fail("RPC_OVERLOADED", "Too many pending HTTP requests")
	}
	w.fetchTickets[credential] = sdkFetchTicket{input: clone(input), lease: lease, expiresAt: now() + 30000}
	return Object{"url": w.browserURL + "/api/fetch", "token": credential}, nil
}
func (w *webServer) sdkFetch(response http.ResponseWriter, request *http.Request) {
	response.Header().Set("Cache-Control", "no-store")
	if request.Method != "POST" || request.Header.Get("Origin") != "" || !localRequest(request.RemoteAddr, request.Host) {
		response.WriteHeader(403)
		return
	}
	credential := strings.TrimPrefix(request.Header.Get("Authorization"), "Bearer ")
	w.mu.Lock()
	ticket, ok := w.fetchTickets[credential]
	delete(w.fetchTickets, credential)
	w.mu.Unlock()
	if !ok || ticket.expiresAt < now() {
		response.WriteHeader(401)
		return
	}
	body, err := io.ReadAll(io.LimitReader(request.Body, browserBodyLimit+1))
	if err != nil || len(body) > browserBodyLimit {
		response.WriteHeader(413)
		return
	}
	ctx, cancel := context.WithTimeout(request.Context(), 60*time.Second)
	defer cancel()
	var reader io.Reader
	if len(body) > 0 {
		reader = bytes.NewReader(body)
	}
	upstream, err := http.NewRequestWithContext(ctx, text(ticket.input["method"]), text(ticket.input["url"]), reader)
	if err != nil {
		w.json(response, 400, Object{"error": errorValue(err)})
		return
	}
	for _, pair := range array(ticket.input["headers"]) {
		values := array(pair)
		upstream.Header.Add(text(values[0]), text(values[1]))
	}
	upstream.Header.Set("X-NewsNext-Credentials", text(ticket.input["credentials"]))
	upstream.Header.Set("X-NewsNext-Redirect", text(ticket.input["redirect"]))
	result, err := w.app.browsers.Fetch(upstream, ticket.lease)
	if err != nil {
		w.json(response, 502, Object{"error": errorValue(err)})
		return
	}
	defer result.Body.Close()
	// Preserve ordinary HTTP status and headers without embedding them in JSON.
	for key, values := range result.Header {
		switch strings.ToLower(key) {
		case "content-encoding", "content-length", "transfer-encoding", "connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailer", "upgrade", "set-cookie":
			continue
		}
		if strings.HasPrefix(strings.ToLower(key), "x-newsnext-") {
			continue
		}
		for _, value := range values {
			response.Header().Add(key, value)
		}
	}
	response.Header().Set("Cache-Control", "no-store")
	response.Header().Set("X-NewsNext-Response", "1")
	response.Header().Set("X-NewsNext-URL", url.PathEscape(result.Request.URL.String()))
	response.WriteHeader(result.StatusCode)
	controller := http.NewResponseController(response)
	controller.SetWriteDeadline(time.Now().Add(60 * time.Second))
	controller.Flush()
	if upstream.Method == "HEAD" || result.StatusCode == 204 || result.StatusCode == 205 || result.StatusCode == 304 {
		return
	}
	if _, err := io.Copy(response, result.Body); err != nil {
		panic(http.ErrAbortHandler)
	}
}
