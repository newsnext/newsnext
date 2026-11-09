package server

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

type webSession struct {
	ExpiresAt int64
	LocalOnly bool
	Radar     Object
}
type loginAttempt struct {
	Count int
	Reset int64
}
type webServer struct {
	browserServer                                      *http.Server
	browserURL                                         string
	fetchTickets                                       map[string]sdkFetchTicket
	authSlots                                          chan struct{}
	documents                                          htmlCache
	app                                                *Server
	mu                                                 sync.RWMutex
	configureMu                                        sync.Mutex
	server                                             *http.Server
	listener                                           net.Listener
	port                                               int
	host, configuredHost, passwordHash                 string
	enabled, requirePassword, portManaged, hostManaged bool
	sessions                                           map[string]*webSession
	attempts                                           map[string]loginAttempt
	authChanged                                        chan struct{}
	radarToken                                         string
	radarMu                                            sync.Mutex
	streams                                            atomic.Int64
}

func token() (string, error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}
func equal(a, b string) bool {
	return len(a) == len(b) && subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1
}
func newWebServer(app *Server) (*webServer, error) {
	w := &webServer{app: app, authSlots: make(chan struct{}, 2), host: "127.0.0.1", configuredHost: "127.0.0.1", enabled: true, sessions: map[string]*webSession{}, attempts: map[string]loginAttempt{}, authChanged: make(chan struct{})}
	if app.Config.DesktopToken != "" {
		w.sessions[app.Config.DesktopToken] = &webSession{ExpiresAt: 9007199254740991}
	}
	return w, nil
}
func (w *webServer) start() error {
	config, err := readJSON(filepath.Join(w.app.Config.Root, "web-server.json"))
	if err != nil && !os.IsNotExist(err) {
		return err
	}
	if config == nil {
		config = Object{}
	}
	if value, ok := config["enabled"]; ok {
		enabled, ok := value.(bool)
		if !ok {
			return invalid("Invalid Web access setting")
		}
		w.enabled = enabled
	}
	if value, ok := config["requireToken"]; ok {
		required, ok := value.(bool)
		if !ok {
			return invalid("Invalid Web password setting")
		}
		w.requirePassword = required
	}
	if host := text(config["host"]); host != "" {
		w.configuredHost = host
	}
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
	if config["port"] != nil {
		if err := checkInteger(config["port"], 0, 65535); err != nil {
			return err
		}
		w.port = int(number(config["port"]))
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
	password, err := os.ReadFile(filepath.Join(w.app.Config.Root, "runtime/web/password-hash"))
	if err != nil && !os.IsNotExist(err) {
		return err
	}
	w.passwordHash = strings.TrimSpace(string(password))
	if w.requirePassword && w.passwordHash == "" {
		return fmt.Errorf("Web access password is not configured")
	}
	if origin := w.app.Config.FrontendOrigin; origin != "" {
		parsed, err := url.Parse(origin)
		if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" || parsed.User != nil || (parsed.Path != "" && parsed.Path != "/") || parsed.RawQuery != "" || parsed.Fragment != "" {
			return invalid("Frontend address must be an HTTP or HTTPS origin")
		}
		w.app.Config.FrontendOrigin = parsed.Scheme + "://" + parsed.Host
	}
	requestedPort := w.port
	server, listener, err := w.bind(w.host, w.port)
	if err != nil {
		return err
	}
	w.server, w.listener = server, listener
	w.port = listener.Addr().(*net.TCPAddr).Port
	if !w.app.Config.Readonly && requestedPort != 0 {
		if err := writePrivate(filepath.Join(w.app.Config.Root, "web-server.json"), Object{"enabled": w.enabled, "host": w.configuredHost, "port": w.port, "requireToken": w.requirePassword}); err != nil {
			return err
		}
	}
	return w.startBrowserHTTP()
}
func validBindHost(host string) bool { return net.ParseIP(host) != nil || host == "localhost" }
func (w *webServer) bind(host string, port int) (*http.Server, net.Listener, error) {
	listener, err := net.Listen("tcp", net.JoinHostPort(host, strconv.Itoa(port)))
	if err != nil {
		return nil, nil, err
	}
	server := &http.Server{Handler: w, ReadHeaderTimeout: 15 * time.Second, IdleTimeout: 15 * time.Second, MaxHeaderBytes: 64 * 1024, BaseContext: func(net.Listener) context.Context { return w.app.ctx }}
	go server.Serve(listener)
	return server, listener, nil
}
func (w *webServer) URL() string {
	w.mu.RLock()
	defer w.mu.RUnlock()
	return "http://127.0.0.1:" + strconv.Itoa(w.port)
}
func (w *webServer) close(ctx context.Context) {
	if w.browserServer != nil {
		w.browserServer.Close()
	}
	w.configureMu.Lock()
	defer w.configureMu.Unlock()
	w.mu.Lock()
	server := w.server
	select {
	case <-w.authChanged:
	default:
		close(w.authChanged)
	}
	w.mu.Unlock()
	if server != nil {
		if err := server.Shutdown(ctx); err != nil {
			server.Close()
		}
	}
}
func localRequest(remote, host string) bool {
	if address, _, err := net.SplitHostPort(remote); err == nil {
		remote = address
	}
	ip := net.ParseIP(remote)
	if ip == nil || !ip.IsLoopback() {
		return false
	}
	parsed, err := url.Parse("http://" + host)
	if err != nil || parsed.User != nil {
		return false
	}
	if parsed.Hostname() == "localhost" {
		return true
	}
	ip = net.ParseIP(parsed.Hostname())
	return ip != nil && ip.IsLoopback()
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
	limit := int64(2 * 1024 * 1024)
	if request.URL.Path == "/api/data/import" {
		limit = 64 * 1024 * 1024
	}
	request.Body = http.MaxBytesReader(response, request.Body, limit)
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
	w.mu.RLock()
	port := w.port
	w.mu.RUnlock()
	requestPort := 80
	if parsed != nil && parsed.Port() != "" {
		requestPort, _ = strconv.Atoi(parsed.Port())
	}
	if err != nil || parsed == nil || parsed.User != nil || parsed.Path != "" || parsed.RawQuery != "" || parsed.Fragment != "" || !validBindHost(parsed.Hostname()) || requestPort != port {
		w.json(response, 403, Object{"error": Object{"message": "Invalid Host header"}})
		return
	}
	origin := parsed.Scheme + "://" + parsed.Host
	if strings.HasPrefix(request.URL.Path, "/api/") {
		if err := w.api(response, request, origin); err != nil {
			w.json(response, 400, Object{"error": errorValue(err)})
		}
		return
	}
	w.resource(response, request, origin)
}
func (w *webServer) api(response http.ResponseWriter, request *http.Request, origin string) error {
	requestOrigin := request.Header.Get("Origin")
	desktopOrigin := w.app.Config.DesktopToken != "" && (requestOrigin == "null" || requestOrigin == "mygo://localhost" || requestOrigin == "http://mygo.localhost" || (w.app.Config.FrontendOrigin != "" && requestOrigin == w.app.Config.FrontendOrigin))
	hostedOrigin := requestOrigin == "https://web.newsnext.app"
	if requestOrigin != "" && requestOrigin != origin && !desktopOrigin && !hostedOrigin {
		w.json(response, 403, Object{"error": Object{"message": "Origin rejected"}})
		return nil
	}
	if hostedOrigin || desktopOrigin {
		response.Header().Set("Access-Control-Allow-Origin", requestOrigin)
		response.Header().Set("Vary", "Origin")
		if request.Method == "OPTIONS" {
			method := request.Header.Get("Access-Control-Request-Method")
			valid := method == "GET" || method == "POST"
			for _, header := range strings.Split(strings.ToLower(request.Header.Get("Access-Control-Request-Headers")), ",") {
				header = strings.TrimSpace(header)
				if header != "" && header != "authorization" && header != "content-type" && header != "x-newsnext-client" {
					valid = false
				}
			}
			if !valid {
				w.json(response, 403, Object{"error": Object{"message": "Preflight rejected"}})
				return nil
			}
			response.Header().Set("Access-Control-Allow-Methods", "GET, POST")
			response.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type, X-NewsNext-Client")
			response.Header().Set("Access-Control-Max-Age", "600")
			response.WriteHeader(204)
			return nil
		}
	}
	authorization := request.Header.Get("Authorization")
	session := w.session(request)
	if desktopOrigin && (session == nil || session.Radar == nil) && !equal(authorization, "Bearer "+w.app.Config.DesktopToken) {
		w.json(response, 403, Object{"error": Object{"message": "Desktop session required"}})
		return nil
	}
	if session != nil && session.Radar != nil && !desktopOrigin {
		w.json(response, 403, Object{"error": Object{"message": "Radar requires a desktop origin"}})
		return nil
	}
	if request.Method == "POST" && request.Header.Get("X-Newsnext-Client") != "web" {
		w.json(response, 403, Object{"error": Object{"message": "Missing client header"}})
		return nil
	}
	path := request.URL.Path
	w.mu.RLock()
	enabled, required := w.enabled, w.requirePassword
	w.mu.RUnlock()
	if path == "/api/radar" {
		if !desktopOrigin || !equal(authorization, "Bearer "+w.app.Config.DesktopToken) {
			w.json(response, 403, Object{"error": Object{"message": "Desktop session required"}})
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
		subscription, err := readSubscription(text(input["href"]))
		if err != nil {
			return err
		}
		if err := w.app.openRadar(Object{"subscription": subscription}); err != nil {
			return err
		}
		w.json(response, 200, Object{"result": nil})
		return nil
	}
	if !enabled && (path == "/api/auth" || path == "/api/login") {
		w.json(response, 403, Object{"error": Object{"message": "Web access is disabled. Enable it in the NewsNext desktop app"}})
		return nil
	}
	if path == "/api/auth" {
		if request.Method != "GET" {
			response.WriteHeader(405)
			return nil
		}
		environment := "development"
		if w.app.Config.Production {
			environment = "production"
		}
		w.json(response, 200, Object{"requireToken": required && !localRequest(request.RemoteAddr, request.Host), "deepLinkScheme": contracts.Environments[environment]["deepLinkScheme"]})
		return nil
	}
	if path == "/api/login" {
		return w.login(response, request, session)
	}
	if session == nil {
		w.json(response, 401, Object{"error": Object{"message": "Sign in to NewsNext"}})
		return nil
	}
	if path == "/api/events" && request.Method == "GET" {
		w.eventStream(response, request, session)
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
	switch path {
	case "/api/image":
		address, validURL := input["url"].(string)
		feedID, validFeed := input["feedId"].(string)
		if !validURL || (input["feedId"] != nil && !validFeed) {
			return invalid("Invalid image request")
		}
		return w.app.image(response, request, address, feedID)
	case "/api/rpc", "/api/data/import":
		if path == "/api/data/import" && text(input["method"]) != "app.importData" {
			return invalid("Expected data import")
		}
		result, err := w.app.webCall(request.Context(), text(input["method"]), object(input["params"]), origin, session.Radar)
		if err != nil {
			return err
		}
		w.json(response, 200, Object{"result": result})
	case "/api/insight":
		result, err := w.app.widgetCall(request.Context(), input)
		if err != nil {
			return err
		}
		w.json(response, 200, Object{"result": result})
	default:
		response.WriteHeader(404)
	}
	return nil
}
func (w *webServer) session(request *http.Request) *webSession {
	now := now()
	token := strings.TrimPrefix(request.Header.Get("Authorization"), "Bearer ")
	w.mu.Lock()
	defer w.mu.Unlock()
	for key, session := range w.sessions {
		if session.ExpiresAt <= now {
			delete(w.sessions, key)
		}
	}
	session := w.sessions[token]
	if session != nil && session.LocalOnly && !localRequest(request.RemoteAddr, request.Host) {
		session = nil
	}
	if !w.enabled {
		if token == w.app.Config.DesktopToken || (session != nil && session.Radar != nil) {
			return session
		}
		return nil
	}
	if session != nil {
		return session
	}
	if !w.requirePassword || localRequest(request.RemoteAddr, request.Host) {
		return &webSession{ExpiresAt: 9007199254740991}
	}
	return nil
}
func (w *webServer) login(response http.ResponseWriter, request *http.Request, session *webSession) error {
	if request.Method != "POST" {
		response.WriteHeader(405)
		return nil
	}
	if session != nil && session.Radar != nil {
		w.json(response, 403, Object{"error": Object{"message": "Web login is unavailable in Radar"}})
		return nil
	}
	input, err := w.body(response, request)
	if err != nil {
		return err
	}
	w.mu.Lock()
	required, hash := w.requirePassword, w.passwordHash
	remote, _, _ := net.SplitHostPort(request.RemoteAddr)
	if required && !localRequest(request.RemoteAddr, request.Host) {
		for key, attempt := range w.attempts {
			if attempt.Reset < now() {
				delete(w.attempts, key)
			}
		}
		if len(w.attempts) >= 4096 && w.attempts[remote].Reset == 0 {
			w.mu.Unlock()
			w.json(response, 429, Object{"error": Object{"message": "Try again shortly"}})
			return nil
		}
		attempt := w.attempts[remote]
		if attempt.Reset < now() {
			attempt = loginAttempt{Reset: now() + 60000}
		}
		attempt.Count++
		w.attempts[remote] = attempt
		if attempt.Count > 10 {
			w.mu.Unlock()
			w.json(response, 429, Object{"error": Object{"message": "Try again in one minute"}})
			return nil
		}
		w.mu.Unlock()
		select {
		case w.authSlots <- struct{}{}:
			defer func() { <-w.authSlots }()
		default:
			w.json(response, 429, Object{"error": Object{"message": "Try again shortly"}})
			return nil
		}
		password := text(input["token"])
		if len(password) > 256 || !verifyPassword(password, hash) {
			w.json(response, 401, Object{"error": Object{"message": "Incorrect password"}})
			return nil
		}
	} else {
		w.mu.Unlock()
	}
	token, err := token()
	if err != nil {
		return err
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	if len(w.sessions) >= 1024 {
		return fmt.Errorf("Too many sessions")
	}
	w.sessions[token] = &webSession{ExpiresAt: now() + 12*3600000, LocalOnly: localRequest(request.RemoteAddr, request.Host)}
	w.json(response, 200, Object{"token": token})
	return nil
}
func (w *webServer) eventStream(response http.ResponseWriter, request *http.Request, session *webSession) {
	if w.streams.Add(1) > 128 {
		w.streams.Add(-1)
		w.json(response, 429, Object{"error": Object{"message": "Too many event streams"}})
		return
	}
	defer w.streams.Add(-1)
	events, cancel := w.app.Subscribe()
	defer cancel()
	w.mu.RLock()
	changed := w.authChanged
	w.mu.RUnlock()
	response.Header().Set("Content-Type", "text/event-stream")
	response.Header().Set("Cache-Control", "no-store")
	controller := http.NewResponseController(response)
	write := func(value string) bool {
		controller.SetWriteDeadline(time.Now().Add(15 * time.Second))
		if _, err := io.WriteString(response, value); err != nil {
			return false
		}
		return controller.Flush() == nil
	}
	if !write(": connected\n\n") {
		return
	}
	ticker := time.NewTicker(20 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case event, ok := <-events:
			if !ok {
				return
			}
			if !write("data: " + string(raw(event)) + "\n\n") {
				return
			}
		case <-ticker.C:
			w.mu.RLock()
			expired := session.ExpiresAt < now()
			w.mu.RUnlock()
			if expired || !write(": heartbeat\n\n") {
				return
			}
		case <-changed:
			return
		case <-request.Context().Done():
			return
		}
	}
}
func (s *Server) webCall(ctx context.Context, method string, input Object, origin string, radar Object) (any, error) {
	if !strings.HasPrefix(method, "app.") {
		return nil, fail("FORBIDDEN", "Method unavailable to application clients")
	}
	if radar != nil && method == "app.updateWebAccess" {
		return nil, fail("FORBIDDEN", "Web access settings are unavailable in Radar")
	}
	if method == "app.radar" {
		if radar == nil {
			return nil, fail("FORBIDDEN", "Radar requires a discovery session")
		}
		return s.radar(ctx, radar)
	}
	result, err := s.Call(ctx, method, input)
	if err != nil {
		return nil, err
	}
	if method == "app.action" && input["name"] == "daemon.getStatus" {
		value := object(result)
		value["insightServerOrigin"] = origin
		return value, nil
	}
	if method == "app.action" && input["name"] == "daemon.getInsights" {
		entries := s.insights.Entries()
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
	allowed := map[string]bool{"history.query": true, "history.search": true, "insights.data": true, "insights.readSnapshot": true, "actions.list": true, "actions.execute": true}
	method := text(input["method"])
	if !allowed[method] {
		return nil, fail("FORBIDDEN", "Widget SDK method is not permitted")
	}
	if method == "actions.execute" {
		query := false
		for _, action := range contracts.Actions {
			if action.Name == input["name"] && action.Kind == "query" {
				query = true
			}
		}
		if !query {
			return nil, fail("FORBIDDEN", "Widget SDK only permits query Actions")
		}
	}
	values := []any{}
	err := s.SDK(ctx, input, func(value any) error { values = append(values, value); return nil })
	return values, err
}
