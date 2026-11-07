package main

import (
	"bufio"
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"

	"newsnext/server/internal/server"
	"newsnext/server/lifecycle"
)

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		var failure *server.Error
		if errors.As(err, &failure) && failure.Code == "ELOCKED" {
			os.Exit(75)
		}
		os.Exit(1)
	}
}
func run() error {
	var options server.Options
	var desktop bool
	flag.StringVar(&options.Root, "config-dir", "", "Configuration directory")
	flag.StringVar(&options.Database, "db", "", "History database")
	flag.StringVar(&options.Endpoint, "endpoint", "", "IPC endpoint")
	flag.StringVar(&options.Resources, "resources", "", "Runtime resources")
	flag.StringVar(&options.FrontendOrigin, "frontend-origin", "", "Development frontend origin")
	flag.BoolVar(&options.Production, "production", false, "Production identity")
	flag.BoolVar(&options.Create, "create", false, "Initialize storage")
	flag.BoolVar(&options.Readonly, "readonly", false, "Read-only storage")
	flag.BoolVar(&desktop, "desktop", false, "Desktop supervision channel")
	flag.Parse()
	if flag.NArg() != 0 {
		return errors.New("Unexpected arguments")
	}
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	if desktop {
		return desktopHost(ctx, cancel, options)
	}
	service, err := server.StartContext(ctx, options)
	if err != nil {
		return err
	}
	fmt.Fprintln(os.Stderr, "NewsNext Server ready:", service.URL())
	select {
	case <-ctx.Done():
	case <-service.Closed():
		return nil
	}
	closeCtx, stop := context.WithTimeout(context.Background(), 15*time.Second)
	defer stop()
	return service.Close(closeCtx)
}

type host struct {
	writeMu    sync.Mutex
	mu         sync.RWMutex
	connection lifecycle.Connection
	service    *server.Server
	closing    bool
	quitID     int
	explicit   bool
}

func (h *host) send(message lifecycle.Message) error {
	body, err := json.Marshal(message)
	if err != nil {
		return err
	}
	if len(body) >= 1<<20 {
		return errors.New("Desktop control frame exceeds size limit")
	}
	h.writeMu.Lock()
	defer h.writeMu.Unlock()
	_, err = os.Stdout.Write(append(body, '\n'))
	return err
}
func (h *host) current() lifecycle.Connection {
	h.mu.RLock()
	defer h.mu.RUnlock()
	connection := h.connection
	if h.service != nil {
		connection.Backend = h.service.URL()
	}
	return connection
}
func desktopHost(ctx context.Context, cancel context.CancelFunc, options server.Options) error {
	resources := options.Resources
	if resources == "" {
		executable, err := os.Executable()
		if err != nil {
			return err
		}
		resources = filepath.Dir(filepath.Dir(executable))
	}
	body, err := os.ReadFile(filepath.Join(resources, "build.json"))
	if err != nil {
		return err
	}
	var build struct {
		Production     bool   `json:"production"`
		DevelopmentURL string `json:"developmentUrl"`
	}
	if err := json.Unmarshal(body, &build); err != nil {
		return err
	}
	options.Production = build.Production
	options.Resources = filepath.Join(resources, "app/daemon")
	options.FrontendOrigin = build.DevelopmentURL
	options.Readonly = os.Getenv("NEWSNEXT_DESKTOP_READONLY") == "1"
	options.Create = !options.Readonly
	config, err := server.ResolveConfig(options)
	if err != nil {
		return err
	}
	options = config.Options
	credential := make([]byte, 32)
	if _, err := rand.Read(credential); err != nil {
		return err
	}
	options.DesktopToken = base64.RawURLEncoding.EncodeToString(credential)
	// FileServer redirects /index.html; custom-scheme WebViews need the directory URL.
	frontend := "mygo://localhost/"
	if options.FrontendOrigin != "" {
		frontend = options.FrontendOrigin
	}
	h := &host{connection: lifecycle.Connection{Root: config.Root, Endpoint: config.Endpoint, Token: options.DesktopToken, PID: os.Getpid(), Frontend: frontend}}
	owned := make(chan lifecycle.Message, 1)
	commands := make(chan lifecycle.Message, 64)
	go func() {
		defer cancel()
		scanner := bufio.NewScanner(os.Stdin)
		scanner.Buffer(make([]byte, 4096), 1<<20)
		for scanner.Scan() {
			var frame lifecycle.Message
			if err := json.Unmarshal(scanner.Bytes(), &frame); err != nil {
				return
			}
			if frame.Kind == "response" && frame.ID == 1 {
				select {
				case owned <- frame:
				default:
				}
			} else if frame.Kind == "request" {
				select {
				case commands <- frame:
				case <-ctx.Done():
					return
				default:
					return
				}
			}
		}
	}()
	defer func() {
		h.mu.RLock()
		id, explicit := h.quitID, h.explicit
		h.mu.RUnlock()
		if id != 0 {
			h.send(lifecycle.Message{Kind: "response", ID: id})
		}
		h.send(lifecycle.Message{Kind: "stopped", Explicit: explicit})
	}()
	if err := h.send(lifecycle.Message{Kind: "request", ID: 1, Method: "claim", Connection: pointer(h.current())}); err != nil {
		return err
	}
	select {
	case claim := <-owned:
		if claim.Error != "" {
			return errors.New(claim.Error)
		}
		if !claim.Owned {
			h.send(lifecycle.Message{Kind: "forwarded"})
			return nil
		}
	case <-ctx.Done():
		return nil
	case <-time.After(20 * time.Second):
		return errors.New("Desktop ownership claim timed out")
	}
	stopped := make(chan struct{})
	go func() {
		defer close(stopped)
		for {
			select {
			case command := <-commands:
				response := lifecycle.Message{Kind: "response", ID: command.ID}
				h.mu.RLock()
				closing := h.closing
				h.mu.RUnlock()
				switch command.Method {
				case "quit":
					if command.Explicit {
						server.PauseDesktop(config.Root)
					}
					h.mu.Lock()
					h.closing = true
					h.quitID = command.ID
					h.explicit = command.Explicit
					h.mu.Unlock()
					cancel()
					return
				case "connect":
					if closing {
						response.Error = "NewsNext is closing"
					} else {
						response.Connection = pointer(h.current())
					}
				default:
					response.Error = "Unknown desktop control method"
				}
				if h.send(response) != nil {
					cancel()
					return
				}
			case <-ctx.Done():
				return
			}
		}
	}()
	release, err := server.AcquireDesktopLease(ctx, config.Root)
	if err != nil {
		if ctx.Err() != nil {
			return nil
		}
		return err
	}
	defer release()
	paused := filepath.Join(config.Root, "runtime/desktop/paused")
	if os.Getenv("NEWSNEXT_DESKTOP_BACKGROUND") == "1" {
		if _, err := os.Stat(paused); err == nil {
			return errors.New("NewsNext was stopped. Open the app to resume.")
		}
	} else if err := os.Remove(paused); err != nil && !os.IsNotExist(err) {
		return err
	}
	options.OnStop = func() { h.mu.Lock(); h.explicit = true; h.mu.Unlock(); server.PauseDesktop(config.Root); cancel() }
	options.OnOpenRadar = func(connection server.RadarConnection) error {
		request, stop := context.WithTimeout(ctx, 15*time.Second)
		defer stop()
		_, err := server.Call(request, config.Endpoint+".desktop", "radar", map[string]any{"backend": connection.Backend, "token": connection.Token})
		return err
	}

	if options.FrontendOrigin != "" {
		if err := checkFrontend(ctx, options.FrontendOrigin, config.Endpoint); err != nil {
			if ctx.Err() != nil {
				return nil
			}
			h.send(lifecycle.Message{Kind: "ready", Error: err.Error()})
			return err
		}
	} else if _, err := os.Stat(filepath.Join(options.Resources, "web/index.html")); err != nil {
		h.send(lifecycle.Message{Kind: "ready", Error: "The bundled NewsNext page is missing. Rebuild the desktop App."})
		return err
	}
	if ctx.Err() != nil {
		return nil
	}
	service, err := server.StartContext(ctx, options)
	if err != nil {
		if ctx.Err() != nil {
			return nil
		}
		h.send(lifecycle.Message{Kind: "ready", Error: err.Error()})
		return err
	}
	h.mu.Lock()
	h.service = service
	h.mu.Unlock()
	defer func() {
		closeCtx, stop := context.WithTimeout(context.Background(), 15*time.Second)
		defer stop()
		service.Close(closeCtx)
	}()
	if ctx.Err() != nil {
		return nil
	}
	events, unsubscribe := service.Subscribe()
	defer unsubscribe()
	h.send(lifecycle.Message{Kind: "ready", Connection: pointer(h.current())})
	for {
		select {
		case event, ok := <-events:
			if !ok {
				return nil
			}
			if event.Name == "daemon.webServerChanged" {
				h.send(lifecycle.Message{Kind: "connection", Connection: pointer(h.current())})
			}
		case <-ctx.Done():
			return nil
		case <-service.Closed():
			return nil
		}
	}
}
func pointer[T any](value T) *T { return &value }
func checkFrontend(ctx context.Context, origin, endpoint string) error {
	deadline, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	client := &http.Client{Timeout: time.Second}
	for {
		request, err := http.NewRequestWithContext(deadline, "GET", strings.TrimRight(origin, "/")+"/__newsnext_dev", nil)
		if err != nil {
			return err
		}
		response, err := client.Do(request)
		if err == nil {
			var value struct {
				App      string `json:"app"`
				Endpoint string `json:"endpoint"`
			}
			err = json.NewDecoder(io.LimitReader(response.Body, 65536)).Decode(&value)
			response.Body.Close()
			if err == nil && response.StatusCode == 200 && value.App == "newsnext-app" && value.Endpoint == endpoint {
				return nil
			}
		}
		select {
		case <-deadline.Done():
			return errors.New("Web development server unavailable; run bun run dev:web first")
		case <-time.After(100 * time.Millisecond):
		}
	}
}
