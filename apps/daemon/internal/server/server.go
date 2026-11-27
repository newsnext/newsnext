package server

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"os"
	"sync"
	"syscall"
	"time"

	"github.com/MoeForge/moego/json"
	"newsnext/server/internal/script"
	daemonprotocol "newsnext/server/protocol"
)

type Server struct {
	desktops            map[string]*Peer
	ready               chan struct{}
	Config              Config
	database            *Database
	workspace           *Workspace
	browsers            *browsers
	catalog             *catalog
	widgets             *widgets
	collection          *collector
	web                 *webServer
	engine              *script.Engine
	httpClient          *http.Client
	rssClient           *http.Client
	networkQueue        *requestQueue
	imageClient         *http.Client
	imageQueue          *requestQueue
	logs                *logger
	events              eventBus
	ctx                 context.Context
	cancel              context.CancelFunc
	mu                  sync.Mutex
	peers               map[*Peer]bool
	listener            net.Listener
	closing             bool
	closed              chan struct{}
	releaseLock         func()
	requests            sync.WaitGroup
	startedAt           int64
	loads               sharedWork[sharedLoad]
	images              imageCache
	radarPlans          radarPlanCache
	cardMu              sync.Mutex
	cardRevision        int64
	readonlyCardLoads   map[string]cardSnapshot
	loadMu              sync.Mutex
	loadControllers     map[string]*loadController
	generation          uint64
	dependenciesChanged chan struct{}
}

func Start(options Options) (*Server, error) { return StartContext(context.Background(), options) }

func StartContext(parent context.Context, options Options) (*Server, error) {
	config, err := ResolveConfig(options)
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithCancel(parent)
	s := &Server{ready: make(chan struct{}), Config: config, ctx: ctx, cancel: cancel, closed: make(chan struct{}), startedAt: now(), peers: map[*Peer]bool{}, desktops: map[string]*Peer{}, loadControllers: map[string]*loadController{}, dependenciesChanged: make(chan struct{}, 1)}
	if err := s.start(); err != nil {
		s.Close(context.Background())
		return nil, err
	}
	return s, nil
}
func (s *Server) start() error {
	if err := s.ctx.Err(); err != nil {
		return err
	}
	started := time.Now()
	var err error
	s.releaseLock, err = acquireDaemonLock(s.ctx, s.Config.Root)
	if err != nil {
		return err
	}
	s.database, err = openDatabase(s.Config.Database, s.Config.Readonly, s.Config.Create)
	if err != nil {
		return err
	}
	s.logs, err = newLogger(s.Config.Logs)
	if err != nil {
		return err
	}
	s.logs.write("info", "newsnext::startup", fmt.Sprintf("database=%.2fms", float64(time.Since(started).Microseconds())/1000))
	s.workspace, err = openWorkspace(s.Config.Root, s.Config.Readonly, func(event Event) {
		s.events.publish(event)
		if event.Name == "state" && s.collection != nil {
			s.collection.wake()
		}
	})
	if err != nil {
		return err
	}
	s.networkQueue = newRequestQueue(s.ctx, defaultRequestPolicy)
	s.imageQueue = newRequestQueue(s.ctx, imageRequestPolicy)
	s.imageClient = &http.Client{Transport: requestTransport{queue: s.imageQueue, base: http.DefaultTransport}, CheckRedirect: checkImageRedirect}
	s.browsers = newBrowsers(s.Config, &s.events, s.logs, s.networkQueue, s.workspace)
	s.browsers.app = s
	s.engine = script.New(s.Config.Resources)
	s.httpClient = &http.Client{Timeout: 60 * time.Second, Transport: requestTransport{queue: s.networkQueue, base: http.DefaultTransport}}
	s.rssClient = &http.Client{Timeout: 60 * time.Second, Transport: http.DefaultTransport}
	s.catalog = &catalog{config: s.Config, engine: s.engine, logs: s.logs, sources: map[string]*Source{}, feeds: map[string]Object{}, events: &s.events, dependenciesChanged: s.dependenciesChanged}
	catalogStarted := time.Now()
	if err := s.catalog.Refresh(s.ctx); err != nil {
		return err
	}
	s.logs.write("info", "newsnext::startup", fmt.Sprintf("catalog=%.2fms, sources=%d", float64(time.Since(catalogStarted).Microseconds())/1000, s.catalog.SourceCount()))
	if err := s.ctx.Err(); err != nil {
		return err
	}
	s.widgets = newWidgets(s)
	if err := s.widgets.Refresh(s.ctx); err != nil {
		return err
	}
	if err := s.ctx.Err(); err != nil {
		return err
	}
	if err := s.widgets.startScheduler(); err != nil {
		return err
	}
	s.collection = newCollector(s)
	if err := s.collection.start(); err != nil {
		return err
	}
	httpStarted := time.Now()
	s.web = newWebServer(s)
	if err := s.web.start(); err != nil {
		return err
	}
	httpDuration := time.Since(httpStarted)
	ipcStarted := time.Now()
	if err := s.startIPC(); err != nil {
		return err
	}
	s.logs.write("info", "newsnext::startup", fmt.Sprintf("http=%.2fms, ipc=%.2fms", float64(httpDuration.Microseconds())/1000, float64(time.Since(ipcStarted).Microseconds())/1000))
	if err := s.watch(); err != nil {
		return err
	}
	if err := s.ctx.Err(); err != nil {
		return err
	}
	if err := s.publishServerInfo(); err != nil {
		return err
	}
	close(s.ready)
	s.logs.write("info", "newsnext::startup", "NewsNext Server ready")
	return nil
}
func (s *Server) URL() string {
	if s.web == nil {
		return ""
	}
	return s.web.URL()
}
func (s *Server) Closed() <-chan struct{} { return s.closed }
func (s *Server) Subscribe() (<-chan Event, func()) {
	channel, cancel := s.events.subscribe()
	return channel, cancel
}
func (s *Server) Close(ctx context.Context) error {
	s.mu.Lock()
	if s.closing {
		s.mu.Unlock()
		select {
		case <-s.closed:
			return nil
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	s.closing = true
	s.cancel()
	listener := s.listener
	peers := []*Peer{}
	for peer := range s.peers {
		peers = append(peers, peer)
	}
	s.mu.Unlock()
	defer close(s.closed)
	if listener != nil {
		listener.Close()
	}
	if s.browsers != nil {
		s.browsers.close()
	}
	for _, peer := range peers {
		peer.Close()
	}
	if s.web != nil {
		s.web.close(ctx)
	}
	if s.collection != nil {
		s.collection.close()
	}
	if s.engine != nil {
		s.engine.Close()
	}
	s.requests.Wait()
	s.loads.wait()
	if s.widgets != nil {
		if s.widgets.scheduler != nil {
			<-s.widgets.scheduler.done
		}
		s.widgets.running.wait()
	}
	s.events.close()
	if s.workspace != nil {
		s.workspace.Close()
	}
	if s.database != nil {
		s.database.Close()
	}
	if s.logs != nil {
		s.logs.close()
	}
	if s.releaseLock != nil {
		s.releaseLock()
		s.releaseLock = nil
	}
	return nil
}
func (s *Server) startIPC() error {
	endpoint := s.Config.Endpoint
	if info, err := os.Lstat(endpoint); err == nil {
		if info.Mode()&os.ModeSocket == 0 {
			return errors.New("IPC path exists and is not a socket")
		}
		ctx, cancel := context.WithTimeout(s.ctx, 500*time.Millisecond)
		_, err := Call(ctx, endpoint, "status", Object{})
		cancel()
		if err == nil {
			return errors.New("NewsNext Server is already running")
		}
		if !errors.Is(err, syscall.ECONNREFUSED) && !errors.Is(err, os.ErrNotExist) {
			return err
		}
		if err := os.Remove(endpoint); err != nil {
			return err
		}
	} else if !os.IsNotExist(err) {
		return err
	}
	listener, err := listenEndpoint(endpoint)
	if err != nil {
		return err
	}
	s.listener = listener
	if info, err := os.Stat(endpoint); err == nil && info.Mode()&os.ModeSocket != 0 {
		if err := os.Chmod(endpoint, 0600); err != nil {
			return err
		}
	}
	go func() {
		for {
			conn, err := listener.Accept()
			if err != nil {
				return
			}
			peer := newPeer(conn)
			peer.register = s.browsers.register
			peer.handler = s.rpc
			peer.afterResponse = func(method string) {
				if method == "stop" || method == daemonprotocol.ServerShutdownMethod {
					s.requestStop(method == "stop")
				}
			}
			peer.closedHook = func() { s.releaseDesktop(peer); s.mu.Lock(); delete(s.peers, peer); s.mu.Unlock() }
			s.mu.Lock()
			if s.closing || len(s.peers) >= 128 {
				s.mu.Unlock()
				peer.Close()
				continue
			}
			s.peers[peer] = true
			s.mu.Unlock()
			go peer.read()
		}
	}()
	return nil
}
func (s *Server) requestStop(explicit bool) {
	if s.Config.OnStop != nil {
		s.Config.OnStop(explicit)
	} else {
		go s.Close(context.Background())
	}
}
func (s *Server) rpc(ctx context.Context, method string, input json.RawMessage, peer *Peer) (any, error) {
	if peer.BrowserID() != "" && method != "browser.badge" && method != "browser.openRadar" {
		return nil, fail("FORBIDDEN", "Browser RPC method is not allowed")
	}
	params := Object{}
	if len(input) > 0 {
		if err := json.Unmarshal(input, &params); err != nil || params == nil {
			return nil, invalid("Expected object parameters")
		}
	}
	switch method {
	case daemonprotocol.ServerInfoMethod:
		return s.serverInfo(), nil
	case daemonprotocol.ServerShutdownMethod:
		return Object{}, nil
	case "desktop.connect":
		return s.connectDesktop(peer, input)
	case "desktop.connection":
		return s.desktopConnection(peer)
	}
	if method == "sdk.request" {
		err := s.SDK(ctx, params, func(value any) error { return peer.Notify("sdk.data", value) })
		return nil, err
	}
	if method == "logsFollow" {
		limit := int(number(params["limit"]))
		if limit < 0 || limit > 500 {
			return nil, invalid("Invalid log limit")
		}
		if boolean(params["follow"]) {
			events, cancel := s.logs.bus.subscribe()
			go func() {
				defer cancel()
				for {
					select {
					case event, ok := <-events:
						if !ok {
							return
						}
						if peer.Notify(event.Name, event.Payload) != nil {
							return
						}
					case <-peer.ctx.Done():
						return
					}
				}
			}()
		}
		return Object{"pid": os.Getpid(), "entries": s.logs.list(limit)}, nil
	}
	if method == "browser.badge" || method == "browser.openRadar" {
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
		if peer.BrowserID() == "" {
			return nil, fail("BROWSER_DISCONNECTED", "Browser session is unavailable")
		}
		if method == "browser.badge" {
			return s.radarCount(params)
		}
		return nil, s.openRadar(Object{"browserId": peer.BrowserID(), "tabId": params["tabId"], "url": params["url"], "title": params["title"]})
	}
	return s.Call(ctx, method, params)
}
func (s *Server) Call(ctx context.Context, method string, input Object) (any, error) {
	select {
	case <-s.ready:
	case <-s.ctx.Done():
		return nil, fail("DAEMON_STOPPING", "NewsNext Server is stopping")
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	s.mu.Lock()
	if s.closing {
		s.mu.Unlock()
		return nil, fail("DAEMON_STOPPING", "NewsNext Server is stopping")
	}
	s.requests.Add(1)
	s.mu.Unlock()
	defer s.requests.Done()
	merged, cancel := context.WithCancel(ctx)
	defer cancel()
	stop := context.AfterFunc(s.ctx, cancel)
	defer stop()
	if err := merged.Err(); err != nil {
		return nil, err
	}
	return s.dispatch(merged, method, input)
}

func (s *Server) noteDependencies() {
	select {
	case s.dependenciesChanged <- struct{}{}:
	default:
	}
}
