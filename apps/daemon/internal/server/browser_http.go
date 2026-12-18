package server

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/MoeForge/moego/json"
)

const browserBodyLimit = 16 << 20
const browserChunkLimit = 256 << 10

type browserSession struct {
	ctx           context.Context
	cancel        context.CancelFunc
	token, ticket string
	expiresAt     int64
	commands      chan Object
	mu            sync.Mutex
	pending       map[string]*browserRequest
}
type browserRequest struct {
	ctx                context.Context
	cancel             context.CancelFunc
	stop               func() bool
	reply              chan rpcReply
	requestBody        io.ReadCloser
	reader             *io.PipeReader
	writer             *io.PipeWriter
	mu                 sync.Mutex
	sequence, received int64
	head               bool
	requestRead        bool
}

func (s *browserSession) close() {
	s.cancel()
	s.mu.Lock()
	requests := s.pending
	s.pending = map[string]*browserRequest{}
	s.mu.Unlock()
	for _, request := range requests {
		request.close(fail("BROWSER_DISCONNECTED", "Browser connection closed"))
	}
}
func (r *browserRequest) close(err error) {
	r.cancel()
	if r.stop != nil {
		r.stop()
	}
	if r.requestBody != nil {
		r.requestBody.Close()
	}
	if r.writer != nil {
		r.writer.CloseWithError(err)
	}
}
func (s *browserSession) begin(ctx context.Context, command Object, body io.ReadCloser, streaming bool) (string, *browserRequest, error) {
	ctx, cancel := context.WithCancel(ctx)
	if err := ctx.Err(); err != nil {
		cancel()
		return "", nil, err
	}
	r := &browserRequest{ctx: ctx, cancel: cancel, reply: make(chan rpcReply, 1), requestBody: body}
	if streaming {
		r.reader, r.writer = io.Pipe()
	}
	id := id()
	r.stop = context.AfterFunc(s.ctx, cancel)
	s.mu.Lock()
	if len(s.pending) >= 64 || s.ctx.Err() != nil {
		s.mu.Unlock()
		r.close(errors.New("Browser connection unavailable"))
		return "", nil, fail("RPC_OVERLOADED", "Browser connection is unavailable or busy")
	}
	s.pending[id] = r
	s.mu.Unlock()
	message := Object{"type": "execute", "id": id, "request": command}
	if deadline, ok := ctx.Deadline(); ok {
		message["deadline"] = deadline.UnixMilli()
	}
	select {
	case s.commands <- message:
	case <-ctx.Done():
		s.finish(id, ctx.Err())
		return "", nil, ctx.Err()
	case <-s.ctx.Done():
		s.finish(id, s.ctx.Err())
		return "", nil, s.ctx.Err()
	}
	return id, r, nil
}
func (s *browserSession) finish(id string, err error) {
	s.mu.Lock()
	r := s.pending[id]
	delete(s.pending, id)
	s.mu.Unlock()
	if r == nil {
		return
	}
	r.close(err)
	select {
	case s.commands <- Object{"type": "cancel", "id": id}:
	default:
	}
}
func (s *browserSession) call(ctx context.Context, command Object) (json.RawMessage, error) {
	id, r, err := s.begin(ctx, command, nil, false)
	if err != nil {
		return nil, err
	}
	defer s.finish(id, nil)
	select {
	case reply := <-r.reply:
		return reply.value, reply.err
	case <-r.ctx.Done():
		return nil, r.ctx.Err()
	}
}
func (s *browserSession) request(id string) *browserRequest {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.pending[id]
}

// The browser session is deliberately separate from Web/desktop API sessions.
func (w *webServer) browserAPI(response http.ResponseWriter, request *http.Request, retired <-chan struct{}) {
	response.Header().Set("Cache-Control", "no-store")
	origin := request.Header.Get("Origin")
	if origin != "" && !extensionOrigin(origin) {
		w.json(response, 403, Object{"error": Object{"message": "Browser extension origin required"}})
		return
	}
	if origin != "" {
		response.Header().Set("Access-Control-Allow-Origin", origin)
		response.Header().Set("Vary", "Origin")
	}
	if request.Method == "OPTIONS" {
		response.Header().Set("Access-Control-Allow-Methods", "GET, POST")
		response.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type, X-NewsNext-Sequence, X-NewsNext-Final")
		response.WriteHeader(204)
		return
	}
	b := w.app.browsers
	if request.URL.Path == "/api/browser/session" {
		if request.Method != "POST" {
			response.WriteHeader(405)
			return
		}
		input, err := w.body(response, request)
		if err != nil {
			w.json(response, 400, Object{"error": errorValue(err)})
			return
		}
		b.mu.Lock()
		client := b.tickets[text(input["ticket"])]
		if client != nil {
			delete(b.tickets, client.session.ticket)
		}
		if client == nil || client.session.expiresAt < now() || client.session.ctx.Err() != nil {
			b.mu.Unlock()
			w.json(response, 401, Object{"error": Object{"message": "Browser ticket is invalid or expired"}})
			return
		}
		b.tokens[client.session.token] = client
		b.mu.Unlock()
		w.json(response, 200, Object{"token": client.session.token, "browserId": client.info["id"], "chunkBytes": browserChunkLimit})
		return
	}
	b.mu.Lock()
	client := b.tokens[strings.TrimPrefix(request.Header.Get("Authorization"), "Bearer ")]
	b.mu.Unlock()
	if client == nil || client.session.ctx.Err() != nil {
		w.json(response, 401, Object{"error": Object{"message": "Browser session required"}})
		return
	}
	s := client.session
	switch request.URL.Path {
	case "/api/browser/events":
		if request.Method != "GET" {
			response.WriteHeader(405)
			return
		}
		b.mu.Lock()
		if b.closed || s.ctx.Err() != nil {
			b.mu.Unlock()
			w.json(response, 401, Object{"error": Object{"message": "Browser session required"}})
			return
		}
		if client.ready {
			b.mu.Unlock()
			response.WriteHeader(409)
			return
		}
		selected := text(b.selection.Browser["id"])
		client.ready = true
		// Only the first connection may establish a choice. Keep an offline selection.
		if selected == "" || selected == text(client.info["id"]) {
			if err := b.selectLocked(client.info); err != nil {
				client.ready = false
				b.mu.Unlock()
				w.json(response, 500, Object{"error": errorValue(err)})
				return
			}
		}
		b.events.publish(Event{Name: "browser.changed", Payload: Object{}})
		b.mu.Unlock()
		defer client.peer.Close()
		response.Header().Set("Content-Type", "text/event-stream")
		controller := http.NewResponseController(response)
		write := func(message Object) bool {
			controller.SetWriteDeadline(time.Now().Add(15 * time.Second))
			_, err := fmt.Fprintf(response, "data: %s\n\n", raw(message))
			return err == nil && controller.Flush() == nil
		}
		updates, unsubscribe := w.app.events.subscribe()
		defer unsubscribe()
		state := w.app.workspace.readSettings()
		iconRevision := state.Revision
		iconColor := text(object(state.Settings["appearance"])["appIconColor"])
		if !write(Object{"type": "ready", "appIconColor": iconColor}) {
			return
		}
		ticker := time.NewTicker(15 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case event, ok := <-updates:
				if !ok {
					return
				}
				var settings settingsState
				switch state := event.Payload.(type) {
				case workspaceSnapshot:
					settings = state.settings
				case settingsState:
					settings = state
				default:
					continue
				}
				if settings.Revision <= iconRevision {
					continue
				}
				iconRevision = settings.Revision
				color := text(object(settings.Settings["appearance"])["appIconColor"])
				if color != iconColor {
					if !write(Object{"type": "icon", "appIconColor": color}) {
						return
					}
					iconColor = color
				}
			case message := <-s.commands:
				if !write(message) {
					return
				}
			case <-ticker.C:
				if !write(Object{"type": "heartbeat"}) {
					return
				}
			case <-retired:
				return
			case <-request.Context().Done():
				return
			case <-s.ctx.Done():
				return
			}
		}
	case "/api/browser/rpc":
		if request.Method != "POST" {
			response.WriteHeader(405)
			return
		}
		input, err := w.body(response, request)
		if err != nil {
			w.json(response, 400, Object{"error": errorValue(err)})
			return
		}
		if method := text(input["method"]); method != "" {
			if method != "browser.badge" && method != "browser.openRadar" && method != "browser.webAddress" {
				response.WriteHeader(403)
				return
			}
			result, err := w.app.browserRPC(request.Context(), method, text(client.info["id"]), object(input["params"]))
			if err != nil {
				w.json(response, 400, Object{"error": errorValue(err)})
			} else {
				w.json(response, 200, Object{"result": result})
			}
			return
		}
		_, hasResult := input["result"]
		_, hasError := input["error"]
		if hasResult == hasError {
			response.WriteHeader(400)
			return
		}
		r := s.request(text(input["id"]))
		if r == nil {
			response.WriteHeader(410)
			return
		}
		var failure error
		if value, ok := input["error"]; ok {
			f := object(value)
			failure = &Error{Code: text(f["code"]), Message: text(f["message"])}
			if text(f["code"]) == "" {
				failure = fail("BROWSER_REQUEST_FAILED", text(f["message"]))
			}
		}
		r.mu.Lock()
		if r.head {
			r.mu.Unlock()
			if failure != nil && r.writer != nil {
				r.writer.CloseWithError(failure)
			}
			response.WriteHeader(409)
			return
		}
		r.head = true
		r.mu.Unlock()
		select {
		case r.reply <- rpcReply{value: raw(input["result"]), err: failure}:
			response.WriteHeader(204)
		default:
			response.WriteHeader(409)
		}
	default:
		prefix := "/api/browser/requests/"
		if !strings.HasPrefix(request.URL.Path, prefix) {
			response.WriteHeader(404)
			return
		}
		parts := strings.Split(strings.TrimPrefix(request.URL.Path, prefix), "/")
		if len(parts) != 2 {
			response.WriteHeader(404)
			return
		}
		r := s.request(parts[0])
		if r == nil || r.ctx.Err() != nil {
			response.WriteHeader(410)
			return
		}
		if parts[1] == "request-body" && request.Method == "GET" {
			r.mu.Lock()
			if r.requestRead {
				r.mu.Unlock()
				response.WriteHeader(409)
				return
			}
			r.requestRead = true
			r.mu.Unlock()
			if r.requestBody == nil {
				response.WriteHeader(204)
				return
			}
			response.Header().Set("Content-Type", "application/octet-stream")
			body, err := io.ReadAll(io.LimitReader(r.requestBody, browserBodyLimit+1))
			if err != nil || len(body) > browserBodyLimit {
				s.finish(parts[0], errors.New("Browser request body exceeds size limit"))
				response.WriteHeader(413)
				return
			}
			response.Write(body)
			return
		}
		if parts[1] != "body" || request.Method != "POST" || r.writer == nil {
			response.WriteHeader(405)
			return
		}
		sequence, err := strconv.ParseInt(request.Header.Get("X-NewsNext-Sequence"), 10, 64)
		if err != nil {
			response.WriteHeader(400)
			return
		}
		r.mu.Lock()
		defer r.mu.Unlock()
		if !r.head || sequence != r.sequence {
			response.WriteHeader(409)
			return
		}
		limit := min(int64(browserChunkLimit), browserBodyLimit-r.received)
		var body []byte
		if request.ContentLength >= 0 && request.ContentLength <= limit {
			body = make([]byte, request.ContentLength)
			_, err = io.ReadFull(request.Body, body)
		} else if request.ContentLength < 0 {
			body, err = io.ReadAll(io.LimitReader(request.Body, limit+1))
		}
		if err != nil || request.ContentLength > limit || int64(len(body)) > limit {
			s.finish(parts[0], errors.New("Browser response exceeds size limit"))
			response.WriteHeader(413)
			return
		}
		stop := context.AfterFunc(request.Context(), func() { r.writer.CloseWithError(request.Context().Err()) })
		defer stop()
		if len(body) > 0 {
			if _, err := r.writer.Write(body); err != nil {
				response.WriteHeader(410)
				return
			}
		}
		r.received += int64(len(body))
		r.sequence++
		if request.Header.Get("X-NewsNext-Final") == "1" {
			r.writer.Close()
		}
		response.WriteHeader(204)
	}
}

type browserResponseBody struct {
	io.ReadCloser
	finish func()
	once   sync.Once
}

func (s *Server) browserRPC(ctx context.Context, method, browserID string, params Object) (any, error) {
	if method == "browser.webAddress" {
		if len(params) != 0 {
			return nil, invalid("Unexpected Web address parameters")
		}
		if s.web == nil {
			return nil, fail("DAEMON_STOPPING", "NewsNext Server is starting")
		}
		s.web.mu.RLock()
		defer s.web.mu.RUnlock()
		if !s.web.enabled {
			return nil, fail("FORBIDDEN", "Enable Web access in NewsNext")
		}
		return Object{"url": s.web.loopbackURLLocked()}, nil
	}
	if err := checkFields(params, requestFields{"tabId url", "title"}); err != nil {
		return nil, err
	}
	if err := checkInteger(params["tabId"], 0, 9007199254740991); err != nil {
		return nil, err
	}
	if _, ok := params["url"].(string); !ok {
		return nil, invalid("Expected browser URL")
	}
	if title, ok := params["title"]; ok {
		if _, ok := title.(string); !ok {
			return nil, invalid("Expected browser title")
		}
	}
	if method == "browser.badge" {
		return s.radarCount(ctx, params)
	}
	return s.openRadar(Object{"browserId": browserID, "tabId": params["tabId"], "url": params["url"], "title": params["title"]})
}

func (b *browserResponseBody) Read(p []byte) (int, error) {
	n, err := b.ReadCloser.Read(p)
	if err != nil {
		b.once.Do(b.finish)
	}
	return n, err
}
func (b *browserResponseBody) Close() error { defer b.once.Do(b.finish); return b.ReadCloser.Close() }

type browserFetchOptions struct {
	credentials string
	redirect    string
	contextURL  string
	render      Object
	plan        *browserRulePlan
}

func (b *browsers) Fetch(request *http.Request, lease *BrowserLease) (*http.Response, error) {
	options := browserFetchOptions{
		credentials: request.Header.Get("X-NewsNext-Credentials"),
		redirect:    request.Header.Get("X-NewsNext-Redirect"),
	}
	request = request.Clone(request.Context())
	request.Header.Del("X-NewsNext-Credentials")
	request.Header.Del("X-NewsNext-Redirect")
	return b.fetch(request, lease, b.requests, options)
}

func (b *browsers) fetch(request *http.Request, lease *BrowserLease, queue *requestQueue, options browserFetchOptions) (*http.Response, error) {
	headers := []any{}
	for key, values := range request.Header {
		for _, value := range values {
			headers = append(headers, []any{key, value})
		}
	}
	hasBody := request.Body != nil && request.Body != http.NoBody
	input := Object{
		"url":      request.URL.String(),
		"method":   request.Method,
		"headers":  headers,
		"redirect": cmp.Or(options.redirect, "follow"),
		"hasBody":  hasBody,
	}
	if options.render != nil {
		input["render"] = options.render
	} else {
		input["credentials"] = cmp.Or(options.credentials, "include")
	}
	if options.contextURL != "" {
		if _, err := parseNetworkURL(options.contextURL); err != nil {
			return nil, invalid("Invalid tab fetch URL")
		}
		input["context"] = options.contextURL
	}
	if err := validateBrowserFetch(input); err != nil {
		return nil, err
	}
	if hasBody && (request.Method == http.MethodGet || request.Method == http.MethodHead) {
		return nil, invalid("GET/HEAD cannot have a body")
	}
	if lease == nil {
		lease = b.Capture()
	}
	lease.Used.Store(true)
	if err := b.Assert(lease); err != nil {
		return nil, err
	}
	ctx, cancel := context.WithCancel(request.Context())
	request = request.WithContext(ctx)
	stop := context.AfterFunc(lease.Context, cancel)
	timing, _ := ctx.Value(requestTimingKey{}).(func(string))
	if timing != nil {
		timing("queue")
	}
	release, err := queue.acquire(ctx, request.URL.String())
	if err != nil {
		stop()
		cancel()
		if changed := b.Assert(lease); changed != nil {
			return nil, changed
		}
		return nil, err
	}
	finish := func() { release(); stop(); cancel() }
	if changed := b.Assert(lease); changed != nil {
		finish()
		return nil, changed
	}
	if options.contextURL == "" && options.render == nil {
		plan := options.plan
		if plan == nil {
			plan = &emptyBrowserRulePlan
		}
		releaseRules, err := b.acquireRules(ctx, lease, *plan)
		if err != nil {
			finish()
			return nil, err
		}
		defer releaseRules()
	}
	if timing != nil {
		timing("request")
	}
	s := lease.client.session
	id, r, err := s.begin(ctx, Object{"name": "browser.fetch", "input": input}, request.Body, true)
	if err != nil {
		finish()
		return nil, err
	}
	cleanup := func() { s.finish(id, nil); finish() }
	go func() { <-r.ctx.Done(); r.writer.CloseWithError(r.ctx.Err()) }()
	select {
	case reply := <-r.reply:
		if changed := b.Assert(lease); changed != nil {
			cleanup()
			return nil, changed
		}
		if reply.err != nil {
			cleanup()
			return nil, reply.err
		}
		var metadata struct {
			Status     int         `json:"status"`
			StatusText string      `json:"statusText"`
			Headers    [][2]string `json:"headers"`
			URL        string      `json:"url"`
		}
		if err := json.Unmarshal(reply.value, &metadata); err != nil || metadata.Status < 200 || metadata.Status > 599 {
			cleanup()
			return nil, errors.New("Invalid browser HTTP response")
		}
		header := http.Header{}
		for _, pair := range metadata.Headers {
			if !strings.HasPrefix(strings.ToLower(pair[0]), "x-newsnext-") {
				header.Add(pair[0], pair[1])
			}
		}
		resolved, err := url.Parse(metadata.URL)
		if err != nil || (resolved.Scheme != "http" && resolved.Scheme != "https") || resolved.Host == "" || resolved.User != nil {
			cleanup()
			return nil, errors.New("Invalid browser response URL")
		}
		final := request.Clone(ctx)
		final.URL = resolved
		if resolved.String() != request.URL.String() {
			if options.render != nil {
				cleanup()
				return nil, invalid("Rendered page changed URL")
			}
			final.Response = &http.Response{StatusCode: 302}
		}
		body := &browserResponseBody{ReadCloser: r.reader, finish: cleanup}
		return &http.Response{StatusCode: metadata.Status, Status: strconv.Itoa(metadata.Status) + " " + metadata.StatusText, Header: header, Body: body, ContentLength: -1, Uncompressed: true, Request: final}, nil
	case <-r.ctx.Done():
		cleanup()
		if err := b.Assert(lease); err != nil {
			return nil, err
		}
		return nil, r.ctx.Err()
	}
}

func extensionOrigin(origin string) bool {
	u, err := url.Parse(origin)
	return err == nil && (u.Scheme == "chrome-extension" || u.Scheme == "moz-extension") && u.Host != "" && u.User == nil && u.Path == "" && u.RawQuery == "" && u.Fragment == ""
}
