package server

import (
	"context"
	"crypto/rand"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/MoeForge/moego/base64"
	"github.com/MoeForge/moego/json"
)

const (
	webCompressionThreshold = 4 << 10
	webStreamWriteTimeout   = 15 * time.Second
	webStreamHeartbeat      = 20 * time.Second
)

type radarSession struct {
	lease     *BrowserLease
	origin    string
	expiresAt int64
	active    bool
	input     Object
}
type webServer struct {
	retired                           chan struct{}
	documents                         htmlCache
	app                               *Server
	mu                                sync.RWMutex
	configureMu                       sync.Mutex
	server                            *http.Server
	listeners                         webListeners
	port                              int
	host, configuredHost              string
	enabled, portManaged, hostManaged bool
	accessChanged                     chan struct{}
	radar                             map[string]radarSession
	desktopRadar                      chan radarDelivery
	streams                           atomic.Int64
}

func token() (string, error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}
func newWebServer(app *Server) *webServer {
	return &webServer{
		app: app, host: "127.0.0.1", configuredHost: "127.0.0.1", enabled: true,
		accessChanged: make(chan struct{}), radar: make(map[string]radarSession),
	}
}
func (w *webServer) start() error {
	config := w.app.workspace.webConfig()
	w.enabled, w.configuredHost = config.Enabled, config.Host
	if host := os.Getenv("NEWSNEXT_WEB_HOST"); host != "" {
		w.configuredHost = host
		w.hostManaged = true
	}
	w.host = w.configuredHost
	if !w.enabled && !w.hostManaged {
		w.host = "127.0.0.1"
	}
	environment := contracts.Environments["development"]
	if w.app.Config.Production {
		environment = contracts.Environments["production"]
	}
	w.port = int(number(environment["webPort"]))
	if config.Port != 0 {
		w.port = config.Port
	}
	if value := os.Getenv("NEWSNEXT_WEB_PORT"); value != "" {
		port, err := strconv.Atoi(value)
		if err != nil {
			return err
		}
		w.port = port
		w.portManaged = port != 0
	}
	if w.port < 0 || w.port > 65535 || (!validBindHost(w.host)) {
		return invalid("Invalid Web bind address")
	}
	listener, err := bindWeb(w.host, w.port)
	if err != nil {
		return err
	}
	w.mu.Lock()
	w.port = listener[0].Addr().(*net.TCPAddr).Port
	w.serveLocked(listener)
	w.mu.Unlock()
	return nil
}
func validBindHost(host string) bool { return net.ParseIP(host) != nil || host == "localhost" }

type webListeners []net.Listener

func (listeners webListeners) close() {
	for _, listener := range listeners {
		listener.Close()
	}
}

func bindWeb(host string, port int) (webListeners, error) {
	if host == "localhost" {
		host = "127.0.0.1"
	}
	listener, err := net.Listen("tcp", net.JoinHostPort(host, strconv.Itoa(port)))
	if err != nil {
		return nil, err
	}
	addr := listener.Addr().(*net.TCPAddr)
	// A specific interface may not cover the loopback address used by local clients.
	if addr.IP.IsUnspecified() || addr.IP.Equal(net.IPv4(127, 0, 0, 1)) {
		return webListeners{listener}, nil
	}
	local, err := net.Listen("tcp4", net.JoinHostPort("127.0.0.1", strconv.Itoa(addr.Port)))
	if err != nil {
		listener.Close()
		return nil, err
	}
	return webListeners{listener, local}, nil
}

// Publish the listener and its settings before accepting requests. A WebSocket
// upgraded on a speculative listener would survive http.Server.Close.
func (w *webServer) serveLocked(listeners webListeners) {
	server := &http.Server{Handler: w, ReadHeaderTimeout: 15 * time.Second, IdleTimeout: 15 * time.Second, MaxHeaderBytes: 64 * 1024, BaseContext: func(net.Listener) context.Context { return w.app.ctx }}
	retired := make(chan struct{})
	server.RegisterOnShutdown(func() { close(retired) })
	w.server, w.listeners, w.retired = server, listeners, retired
	for _, listener := range listeners {
		go server.Serve(listener)
	}
}
func (w *webServer) URL() string {
	w.mu.RLock()
	defer w.mu.RUnlock()
	return w.loopbackURLLocked()
}
func (w *webServer) loopbackURLLocked() string {
	return "http://localhost:" + strconv.Itoa(w.port)
}

// Pin credential-bearing local requests to the daemon's IPv4 loopback listener.
func (w *webServer) localURL() string {
	w.mu.RLock()
	defer w.mu.RUnlock()
	return "http://127.0.0.1:" + strconv.Itoa(w.port)
}
func (w *webServer) close(ctx context.Context) {
	w.configureMu.Lock()
	defer w.configureMu.Unlock()
	w.mu.Lock()
	server := w.server
	select {
	case <-w.accessChanged:
	default:
		close(w.accessChanged)
	}
	w.mu.Unlock()
	if server != nil {
		if err := server.Shutdown(ctx); err != nil {
			server.Close()
		}
	}
}
func loopbackPeer(remote string) bool {
	if address, _, err := net.SplitHostPort(remote); err == nil {
		remote = address
	}
	return net.ParseIP(remote).IsLoopback()
}

func localRequest(remote, host string) bool {
	if !loopbackPeer(remote) {
		return false
	}
	parsed, err := url.Parse("http://" + host)
	if err != nil || parsed.User != nil {
		return false
	}
	if parsed.Hostname() == "localhost" {
		return true
	}
	return net.ParseIP(parsed.Hostname()).IsLoopback()
}
func (w *webServer) json(response http.ResponseWriter, status int, value any) {
	response.Header().Set("Content-Type", "application/json")
	response.Header().Set("Cache-Control", "no-store")
	response.WriteHeader(status)
	json.NewEncoder(response).Encode(value)
}
func (w *webServer) body(response http.ResponseWriter, request *http.Request) (Object, error) {
	if !strings.HasPrefix(request.Header.Get("Content-Type"), "application/json") {
		return nil, invalid("Expected JSON")
	}
	request.Body = http.MaxBytesReader(response, request.Body, webInputLimit)
	decoder := json.NewDecoder(request.Body)
	value := Object{}
	if err := decoder.Decode(&value); err != nil || value == nil {
		if err != nil {
			return nil, err
		}
		return nil, invalid("Expected object")
	}
	var extra any
	if decoder.Decode(&extra) != io.EOF {
		return nil, invalid("Unexpected data after JSON object")
	}
	return value, nil
}
func (w *webServer) ServeHTTP(response http.ResponseWriter, request *http.Request) {
	response.Header().Set("X-Content-Type-Options", "nosniff")
	response.Header().Set("Referrer-Policy", "no-referrer")
	parsed, err := url.Parse("http://" + request.Host)
	server, _ := request.Context().Value(http.ServerContextKey).(*http.Server)
	w.mu.RLock()
	port, accessChanged, active, retired := w.port, w.accessChanged, w.server, w.retired
	w.mu.RUnlock()
	if server != nil && server != active {
		response.WriteHeader(http.StatusServiceUnavailable)
		return
	}
	requestPort := 80
	if parsed != nil && parsed.Port() != "" {
		requestPort, _ = strconv.Atoi(parsed.Port())
	}
	if err != nil || parsed == nil || parsed.User != nil || parsed.Path != "" || parsed.RawQuery != "" || parsed.Fragment != "" || !validBindHost(parsed.Hostname()) || requestPort != port {
		w.json(response, 403, Object{"error": Object{"message": "Invalid Host header"}})
		return
	}
	// Extension sessions remain available when ordinary Web access is disabled.
	if strings.HasPrefix(request.URL.Path, "/api/browser/") {
		if parsed.Hostname() != "127.0.0.1" || !loopbackPeer(request.RemoteAddr) {
			response.WriteHeader(http.StatusForbidden)
			return
		}
		w.browserAPI(response, request, retired)
		return
	}
	origin := parsed.Scheme + "://" + parsed.Host
	if strings.HasPrefix(request.URL.Path, "/api/") {
		if err := w.api(response, request, origin, port, accessChanged); err != nil {
			w.json(response, 400, Object{"error": errorValue(err)})
		}
		return
	}
	w.resource(response, request, origin)
}
func requiresDesktopRPC(method string, params Object) bool {
	switch method {
	case "app.storageUsage", "app.storagePreview", "app.storageRetention", "app.cleanStorage", "app.resetData", "app.patchSettings",
		"app.selectBrowser", "app.renameBrowserConnection", "app.removeBrowserConnection", "app.relinkBrowserConnection",
		"app.webAccess", "app.updateProxy", "app.checkWebPort", "app.updateWebAccess":
		return true
	case "app.action":
		// An inline definition includes its own network and command grants.
		// Only a trusted local caller may supply one. Installed Feeds keep
		// using the permissions in the host's catalog.
		name := text(params["name"])
		return desktopDiagnosticAction(name) || name == "developer.runFeed" && object(params["input"])["source"] != nil
	default:
		return false
	}
}

func desktopDiagnosticAction(name string) bool {
	return name == "daemon.getLogs" || name == "daemon.setLogLevel"
}

func (w *webServer) rejectDesktopRPC(response http.ResponseWriter) {
	w.json(response, http.StatusForbidden, Object{"error": errorValue(fail("DESKTOP_SESSION_REQUIRED", "This operation requires NewsNext on the host computer"))})
}

// A per-connection delivery hint. It never authorizes a request.
const webStreamHeader = "X-NewsNext-Stream"

type cardLoadStreamKey struct{}

// Native Settings does not use card contents. The Web caller already gets
// the complete card in its load response, while other clients need the event.
func (event Event) skipWebStream(streamID string, desktop bool) bool {
	return event.Name == "liveCard.changed" && (desktop || event.skipStream == streamID)
}

// Recheck after a snapshot read or slow write, before processing queued work.
func streamActive(accessChanged <-chan struct{}) bool {
	select {
	case <-accessChanged:
		return false
	default:
		return true
	}
}

// A retired listener only needs to redirect clients if the port changed.
func (w *webServer) portChangeEvent(previous int) (Event, bool) {
	w.mu.RLock()
	port := w.port
	w.mu.RUnlock()
	if port == previous {
		return Event{}, false
	}
	return webServerPortEvent(port), true
}

func (w *webServer) api(response http.ResponseWriter, request *http.Request, origin string, port int, accessChanged <-chan struct{}) error {
	requestOrigin := request.Header.Get("Origin")
	path := request.URL.Path
	if path == "/api/live" && (requestOrigin != origin || len(request.Header.Values("Origin")) != 1) {
		w.json(response, 403, Object{"error": Object{"message": "Same-origin Web connection required"}})
		return nil
	}
	hostedOrigin := requestOrigin == "https://web.newsnext.app" ||
		(requestOrigin == "http://localhost:7333" && w.app != nil && !w.app.Config.Production && localRequest(request.RemoteAddr, request.Host))
	if requestOrigin != "" && requestOrigin != origin && !hostedOrigin {
		w.json(response, 403, Object{"error": Object{"message": "Origin rejected"}})
		return nil
	}
	if hostedOrigin {
		response.Header().Set("Access-Control-Allow-Origin", requestOrigin)
		response.Header().Set("Vary", "Origin")
		if request.Method == "OPTIONS" {
			method := request.Header.Get("Access-Control-Request-Method")
			valid := method == "GET" || method == "POST"
			allowStream := method == "POST" && request.URL.Path == "/api/rpc"
			for _, header := range strings.Split(strings.ToLower(request.Header.Get("Access-Control-Request-Headers")), ",") {
				header = strings.TrimSpace(header)
				if allowStream && strings.EqualFold(header, webStreamHeader) {
					continue
				}
				if header != "" && header != "content-type" && header != "x-newsnext-client" {
					valid = false
				}
			}
			if !valid {
				w.json(response, 403, Object{"error": Object{"message": "Preflight rejected"}})
				return nil
			}
			response.Header().Set("Access-Control-Allow-Methods", "GET, POST")
			allowedHeaders := "Content-Type, X-NewsNext-Client"
			if allowStream {
				allowedHeaders += ", " + webStreamHeader
			}
			response.Header().Set("Access-Control-Allow-Headers", allowedHeaders)
			response.Header().Set("Access-Control-Max-Age", "600")
			response.WriteHeader(204)
			return nil
		}
	}
	authorization := request.Header.Get("Authorization")
	desktop := requestOrigin == "" && localRequest(request.RemoteAddr, request.Host) &&
		strings.HasPrefix(authorization, "Bearer ") && w.app.desktopAuthorized(strings.TrimPrefix(authorization, "Bearer "))
	w.mu.RLock()
	enabled := w.enabled
	w.mu.RUnlock()
	if request.Method == "POST" && request.Header.Get("X-Newsnext-Client") != "web" {
		w.json(response, 403, Object{"error": Object{"message": "Missing client header"}})
		return nil
	}
	if !enabled && (!desktop || path == "/api/radar") {
		w.json(response, 403, Object{"error": Object{"message": "Web access is disabled. Enable it in the NewsNext desktop app"}})
		return nil
	}
	if (path == "/api/events" || path == "/api/live") && request.Method == "GET" {
		if w.streams.Add(1) > 128 {
			w.streams.Add(-1)
			w.json(response, 429, Object{"error": Object{"message": "Too many event streams"}})
			return nil
		}
		defer w.streams.Add(-1)
		if path == "/api/live" {
			w.cardSocket(response, request, origin, port, accessChanged)
		} else {
			w.eventStream(response, request, port, accessChanged, desktop)
		}
		return nil
	}
	if request.Method != "POST" {
		response.WriteHeader(405)
		return nil
	}
	input, err := w.body(response, request)
	if err != nil {
		return err
	}
	var encoding webResultEncoding
	if !desktop && (path == "/api/rpc" || path == "/api/widget") {
		var ok bool
		if encoding, ok = negotiateWebResult(response, request); !ok {
			return nil
		}
	}
	switch path {
	case "/api/radar":
		if requestOrigin != origin || !localRequest(request.RemoteAddr, request.Host) {
			return fail("FORBIDDEN", "Radar requires a local desktop panel")
		}
		if renameTicket := text(input["renameTicket"]); renameTicket != "" {
			name, ok := input["name"].(string)
			if !ok || len(input) != 3 || text(input["browserConnectionId"]) == "" {
				return invalid("Expected a connection name")
			}
			connection, err := w.app.browsers.rename(text(input["browserConnectionId"]), name, renameTicket)
			if err != nil {
				return err
			}
			w.json(response, 200, Object{"result": connection})
			return nil
		}
		ticket := text(input["ticket"])
		if ticket == "" || len(input) != 1 {
			return invalid("Expected a Radar ticket")
		}
		result, err := w.discoverRadar(request.Context(), origin, ticket)
		if err != nil {
			return err
		}
		w.json(response, 200, Object{"result": result})
	case "/api/image":
		address, validURL := input["url"].(string)
		feedID, validFeed := input["feedId"].(string)
		connectionID, validBrowser := input["browserConnectionId"].(string)
		if !validURL || (input["feedId"] != nil && !validFeed) || (input["browserConnectionId"] != nil && (!validBrowser || connectionID == "")) {
			return invalid("Invalid image request")
		}
		return w.app.image(response, request, address, feedID, connectionID)
	case "/api/rpc":
		method := text(input["method"])
		params := object(input["params"])
		if !desktop && requiresDesktopRPC(method, params) {
			w.rejectDesktopRPC(response)
			return nil
		}
		frame := Object{}
		ctx := context.WithValue(request.Context(), workspaceCommitKey{}, func(state json.RawMessage) {
			frame["state"] = state
		})
		var streamID string
		if !desktop && path == "/api/rpc" {
			if streams := request.Header.Values(webStreamHeader); len(streams) == 1 && len(streams[0]) == 16 {
				streamID = streams[0]
			}
		}
		result, err := w.app.webCall(ctx, method, params, origin, streamID)
		if err != nil {
			return err
		}
		// Import and reset already return a full State as their result.
		if _, isState := result.(State); isState {
			delete(frame, "state")
		}
		frame["result"] = result
		if desktop {
			w.json(response, 200, frame)
			return nil
		}
		return encoding.write(response, frame)
	case "/api/widget":
		result, err := w.app.widgetCall(request.Context(), input)
		if err != nil {
			return err
		}
		return encoding.write(response, Object{"result": result})
	default:
		response.WriteHeader(404)
	}
	return nil
}
func (w *webServer) eventStream(response http.ResponseWriter, request *http.Request, port int, accessChanged <-chan struct{}, desktop bool) {
	events, cancel := w.app.Subscribe()
	defer cancel()
	var radar chan radarDelivery
	if desktop {
		radar = make(chan radarDelivery)
		w.mu.Lock()
		w.desktopRadar = radar
		w.mu.Unlock()
		defer func() {
			w.mu.Lock()
			if w.desktopRadar == radar {
				w.desktopRadar = nil
			}
			w.mu.Unlock()
		}()
	}
	var streamID string
	if !desktop {
		streamID = id()
		response.Header().Set(webStreamHeader, streamID)
		response.Header().Set("Access-Control-Expose-Headers", webStreamHeader)
	}
	response.Header().Set("Content-Type", "text/event-stream")
	response.Header().Set("Cache-Control", "no-store")
	controller := http.NewResponseController(response)
	write := func(value string) bool {
		controller.SetWriteDeadline(time.Now().Add(webStreamWriteTimeout))
		defer controller.SetWriteDeadline(time.Time{})
		if _, err := io.WriteString(response, value); err != nil {
			return false
		}
		return controller.Flush() == nil
	}
	writeEvent := func(event Event) bool {
		var frame strings.Builder
		frame.WriteString("data: ")
		encoder := json.NewEncoder(&frame)
		encoder.SetEscapeHTML(false)
		if err := encoder.Encode(event); err != nil {
			return false
		}
		frame.WriteByte('\n') // Encode already terminated the data line.
		return write(frame.String())
	}
	// Subscribe first so changes during the snapshot read remain queued.
	if !write(": connected\n\n") {
		return
	}
	initial := w.app.workspace.initialEvent()
	if !streamActive(accessChanged) || !writeEvent(initial) {
		return
	}
	ticker := time.NewTicker(webStreamHeartbeat)
	defer ticker.Stop()
	for streamActive(accessChanged) {
		select {
		case delivery := <-radar:
			ok := writeEvent(Event{Name: "radar.open", Payload: Object{"origin": delivery.origin, "ticket": delivery.ticket}})
			delivery.sent <- ok
			if !ok {
				return
			}
		case event, ok := <-events:
			if !ok {
				return
			}
			if event.skipWebStream(streamID, desktop) {
				continue
			}
			if !writeEvent(event) {
				return
			}
		case <-ticker.C:
			if !write(": heartbeat\n\n") {
				return
			}
		case <-accessChanged:
			continue
		case <-request.Context().Done():
			return
		}
	}
	if event, changed := w.portChangeEvent(port); changed {
		writeEvent(event)
	}
}
func (s *Server) webCall(ctx context.Context, method string, input Object, origin, streamID string) (any, error) {
	if !strings.HasPrefix(method, "app.") {
		return nil, fail("FORBIDDEN", "Method unavailable to application clients")
	}
	var action string
	if method == "app.action" {
		action = text(input["name"])
	}
	if action == "liveCard.load" && streamID != "" {
		ctx = context.WithValue(ctx, cardLoadStreamKey{}, streamID)
	}
	result, err := s.Call(ctx, method, input)
	if err != nil {
		return nil, err
	}
	switch action {
	case "daemon.getStatus":
		value := object(result)
		value["widgetServerOrigin"] = origin
		return value, nil
	case "daemon.getWidgets":
		// The Action already returned a private copy of the catalog.
		entries := result.([]Object)
		for _, entry := range entries {
			if path := text(entry["url"]); path != "" {
				entry["url"] = origin + path
			}
		}
		return entries, nil
	}
	return result, nil
}
func (s *Server) widgetCall(ctx context.Context, input Object) (any, error) {
	if emptyWidgetSearch(input) {
		return []any{emptyWidgetPage()}, nil
	}
	if strings.HasPrefix(text(input["method"]), "instance.") {
		value, err := s.widgetInstanceCall(ctx, input)
		if err != nil {
			return nil, err
		}
		return []any{value}, nil
	}
	allowed := map[string]bool{"history.query": true, "history.search": true, "widgets.data": true, "widgets.readSnapshot": true, "actions.list": true, "actions.execute": true}
	method := text(input["method"])
	if !allowed[method] {
		return nil, fail("FORBIDDEN", "Widget SDK method is not permitted")
	}
	if method == "actions.list" || method == "actions.execute" {
		ctx = context.WithValue(ctx, actionScopeKey{}, widgetViewActions)
	}
	values := []any{}
	err := s.SDK(ctx, input, func(value any) error { values = append(values, value); return nil })
	return values, err
}
