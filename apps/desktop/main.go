package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"runtime"
	"syscall"
	"time"

	"github.com/egoist/mygo"
	"newsnext/desktop/internal/protocol"
	"newsnext/desktop/locales"
)

type desktopApp struct {
	backend             *backend
	connection          protocol.Connection
	window              *mygo.Window
	tray                *mygo.Tray
	requested           bool
	quitting            bool
	state               string
	document            string
	readyTimer          *time.Timer
	zoom                float64
	settingsMessage     string
	settingsInstalling  bool
	settingsInstallPath string
	settingsRequested   bool
	settingsVisible     bool
	settingsTab         string
	settingsRevision    uint64
	iconColor           string
	appIconMenuItem     *mygo.MenuItem
	updatesAvailable    bool
	updatesAutomatic    bool
	shutdownDone        chan struct{}
	resources           string
	cancel              context.CancelFunc
	started             chan struct{}
}

// Desktop exposes native actions only. Business data uses the daemon's HTTP API.
type Desktop struct{ app *desktopApp }

type Connection struct {
	Backend string `json:"backend"`
	Token   string `json:"token"`
}

func (d *Desktop) Connect(ctx context.Context, document string) (Connection, error) {
	trusted := false
	mygo.RunOnMain(func() {
		page := mygo.CallerPage(ctx)
		trusted = page != nil && d.app.window != nil && page == d.app.window.Page()
	})
	if !trusted {
		return Connection{}, errors.New("desktop connection requires a trusted application page")
	}
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	response, err := d.app.backend.call(ctx, protocol.Message{Method: "connect"})
	if err != nil {
		return Connection{}, err
	}
	if response.Connection == nil {
		return Connection{}, errors.New("desktop connection is unavailable")
	}
	mygo.RunOnMain(func() {
		if mygo.CallerWindow(ctx) == d.app.window && ctx.Err() == nil {
			if d.app.document != document && d.app.settingsVisible {
				d.app.settingsRequested = true
				d.app.settingsVisible = false
			}
			d.app.document = document
			d.app.waitForRender()
		}
	})
	return Connection{Backend: response.Connection.Backend, Token: response.Connection.Token}, nil
}

func (d *Desktop) Rendered(ctx context.Context, document, failure string) {
	mygo.RunOnMain(func() {
		a := d.app
		if ctx.Err() != nil || mygo.CallerWindow(ctx) != a.window || document != a.document || a.state != "loading" {
			return
		}
		if a.readyTimer != nil {
			a.readyTimer.Stop()
		}
		if failure != "" {
			a.state = "failed"
			a.report(errors.New(failure))
			return
		}
		a.state = "ready"
		a.reveal()
		a.emitSettingsRequest()
	})
}

// SetLocale mirrors the shared language preference; the native window adds no second setting.
func (d *Desktop) SetLocale(locale string) error {
	switch locale {
	case "", "en", "zh-CN", "zh-TW":
	default:
		return errors.New("unsupported app language")
	}
	mygo.RunOnMain(func() { mygo.App.SetLocale(locale) })
	return nil
}

func (d *Desktop) OpenSettings(tab string) error {
	if !validSettingsTab(tab) {
		return errors.New("unknown desktop settings tab")
	}
	settingsMain(func() { d.app.settingsTab = tab; d.app.showSettings() })
	return nil
}

func (d *Desktop) OpenExternal(value string) error {
	u, err := url.Parse(value)
	if err != nil || u.Host == "" && u.Scheme != "mailto" {
		return errors.New("invalid external URL")
	}
	switch u.Scheme {
	case "https", "http", "mailto":
		return mygo.Shell.OpenExternal(value)
	}
	return errors.New("unsupported external URL")
}

func (a *desktopApp) report(err error) {
	if a.quitting {
		return
	}
	fmt.Fprintln(os.Stderr, err)
	if a.requested {
		go mygo.Dialog.Message(mygo.MessageOptions{Type: mygo.MessageError, Title: locales.CouldNotOpen(), Message: err.Error()})
	}
}

func (a *desktopApp) waitForRender() {
	if a.readyTimer != nil {
		a.readyTimer.Stop()
	}
	a.state = "loading"
	a.readyTimer = time.AfterFunc(30*time.Second, func() {
		mygo.RunOnMain(func() {
			if a.state == "loading" && !a.quitting {
				a.state = "failed"
				a.report(errors.New("The NewsNext page did not finish rendering. Open NewsNext again to retry."))
			}
		})
	})
}

func (a *desktopApp) showWindow() {
	if a.quitting {
		return
	}
	a.requested = true
	if a.connection.Backend == "" {
		return
	}
	mygo.App.Dock.Show()
	if a.window == nil {
		titlebar := mygo.TitleBarDefault
		if runtime.GOOS == "darwin" || runtime.GOOS == "windows" {
			titlebar = mygo.TitleBarHiddenInset
		}
		trusted := []string{}
		if u, err := url.Parse(a.connection.Frontend); err == nil && u.Scheme == "http" {
			trusted = append(trusted, u.Scheme+"://"+u.Host)
		}
		win := mygo.NewWindow(mygo.WindowOptions{Title: "NewsNext", Width: 1280, Height: 820, MinWidth: 720, MinHeight: 480, Hidden: true, TitleBarStyle: titlebar, StateKey: "main", Page: mygo.PageOptions{ZoomFactor: a.zoom, TrustedOrigins: trusted, PreloadScript: "window.__NEWSNEXT_DESKTOP_HOST__ = true;"}})
		a.window = win
		configureWebView(a.resources)
		a.waitForRender()
		win.OnClosed(func() {
			if a.readyTimer != nil {
				a.readyTimer.Stop()
			}
			a.window = nil
			a.state = "closed"
			a.document = ""
			a.requested = false
			a.settingsVisible = false
			a.settingsRequested = false
			a.syncDock()
		})
		win.Page().OnWillNavigate(func(e *mygo.NavigateEvent) {
			if !allowedNavigation(e.URL, a.connection.Frontend) {
				e.PreventDefault()
				go (&Desktop{a}).OpenExternal(e.URL)
			}
		})
		win.Page().OnDidFailLoad(func(err *mygo.LoadError) { a.state = "failed"; a.report(err) })
		win.Page().OnRenderProcessGone(func(reason string) { a.state = "failed"; a.report(fmt.Errorf("WebView stopped: %s", reason)) })
		if err := win.Page().LoadURL(a.connection.Frontend); err != nil {
			a.report(err)
		}
	} else if a.state == "failed" {
		a.waitForRender()
		a.window.Page().Reload()
	}
	a.reveal()
}

func allowedNavigation(value, frontend string) bool {
	u, err := url.Parse(value)
	base, baseErr := url.Parse(frontend)
	if err == nil && runtime.GOOS == "windows" && u.Scheme == "http" && u.Host == "mygo.localhost" {
		u.Scheme = "mygo"
		u.Host = "localhost"
	}
	if err != nil || baseErr != nil || u.User != nil {
		return false
	}
	if u.Scheme != base.Scheme || u.Host != base.Host {
		return false
	}
	return u.Path == "" || u.Path == "/" || u.Path == "/index.html"
}

func (a *desktopApp) reveal() {
	if a.window == nil || a.state != "ready" || !a.requested || a.quitting {
		return
	}
	if a.window.IsMinimized() {
		a.window.Restore()
	}
	a.window.Show()
	a.window.Focus()
	mygo.App.Focus()
}

func (a *desktopApp) syncDock() {
	if len(mygo.Windows()) == 0 {
		mygo.App.Dock.Hide()
	} else {
		mygo.App.Dock.Show()
	}
}

func (a *desktopApp) status() *protocol.Status {
	return &protocol.Status{Resources: a.resources, PID: os.Getpid(), DaemonPID: a.connection.PID, WindowVisible: a.window != nil && a.window.IsVisible(), WindowState: a.state, SettingsVisible: a.settingsVisible && a.window != nil && a.window.IsVisible(), TrayVisible: a.tray != nil, Backend: a.connection.Backend, Frontend: a.connection.Frontend}
}

func (a *desktopApp) control(message protocol.Message) {
	switch message.Kind {
	case "request":
		response := protocol.Message{Kind: "response", ID: message.ID}
		mygo.RunOnMain(func() {
			switch message.Method {
			case "open":
				a.showWindow()
			case "status":
			default:
				response.Error = "Unknown native control method"
			}
			response.Status = a.status()
		})
		_ = a.backend.send(response)
	case "connection":
		if message.Connection != nil {
			mygo.RunOnMain(func() {
				a.connection = *message.Connection
				if a.window != nil && !a.quitting && message.Method == "restart" {
					if a.settingsVisible {
						a.settingsRequested = true
						a.settingsVisible = false
					}
					a.waitForRender()
					a.window.Page().Reload()
				}
			})
		}
	case "stopped":
		mygo.RunOnMain(func() { a.quit(false) })
	}
}

// Shutdown starts once and finishes before mygo relaunches an updated App.
// It must not cancel mygo's quit event: doing so cancels Relaunch too.
func (a *desktopApp) shutdown(explicit bool) {
	if a.quitting {
		return
	}
	a.quitting = true
	if a.readyTimer != nil {
		a.readyTimer.Stop()
	}
	a.cancel()
	a.shutdownDone = make(chan struct{})
	go func() {
		<-a.started
		a.backend.close(explicit)
		close(a.shutdownDone)
	}()
}

func (a *desktopApp) quit(explicit bool) {
	if a.quitting {
		return
	}
	a.shutdown(explicit)
	mygo.App.Quit()
}

func (a *desktopApp) beforeQuit(*mygo.QuitEvent) {
	// Relaunch opens the new App in the foreground even when a browser
	// originally started this instance in the background.
	_ = os.Unsetenv("NEWSNEXT_DESKTOP_BACKGROUND")
	a.shutdown(true)
}

func (a *desktopApp) waitForShutdown() {
	if a.shutdownDone != nil {
		<-a.shutdownDone
	}
}

func (a *desktopApp) start(ctx context.Context) {
	connection, err := a.backend.start(ctx, a.resources)
	close(a.started)
	mygo.RunOnMain(func() {
		if a.quitting {
			return
		}
		if err != nil {
			if !errors.Is(err, errForwarded) {
				a.report(err)
			}
			a.quit(false)
			return
		}
		a.connection = connection

		a.loadPreferences()
		if err := applyAppIcon(a, appIcon(a.selectedIconColor()).PNG); err != nil {
			a.report(err)
		}
		a.makeTray()
		if a.requested {
			a.showWindow()
		}
	})
	go func() { <-a.backend.done; mygo.RunOnMain(func() { a.quit(false) }) }()
}

func main() {
	ctx, cancel := context.WithCancel(context.Background())
	a := &desktopApp{requested: os.Getenv("NEWSNEXT_DESKTOP_BACKGROUND") != "1", zoom: 1, state: "closed", cancel: cancel, started: make(chan struct{})}
	a.backend = newBackend(a.control)
	a.useUpdater()
	mygo.Bind(&Desktop{a})
	if os.Getenv("MYGO_GENERATE") == "" {
		resources, err := configurePaths()
		if err != nil {
			log.Fatal(err)
		}
		a.resources = resources
	}
	mygo.App.OnLocaleChanged(func(string) {
		if !mygo.App.IsReady() {
			return
		}
		a.makeMenu()
		if a.tray != nil {
			a.tray.Destroy()
			a.tray = nil
			a.makeTray()
		}
	})
	mygo.App.OnWindowAllClosed(a.syncDock)
	mygo.App.OnActivate(func(visible bool) {
		if !visible {
			a.showWindow()
		}
	})
	mygo.App.OnBeforeQuit(a.beforeQuit)
	mygo.App.OnWillQuit(func(*mygo.QuitEvent) {
		if a.tray != nil {
			a.tray.Destroy()
			a.tray = nil
		}
	})
	mygo.App.OnQuit(a.waitForShutdown)
	mygo.App.WhenReady(func() {
		if err := mygo.Protocol.Handle("mygo", mygo.FileServer(os.DirFS(filepath.Join(a.resources, "app", "daemon", "web")))); err != nil {
			log.Print(err)
			close(a.started)
			a.quit(false)
			return
		}
		if !a.requested {
			mygo.App.Dock.Hide()
		}
		a.makeMenu()
		go a.start(ctx)
	})
	signals := make(chan os.Signal, 1)
	signal.Notify(signals, syscall.SIGTERM, syscall.SIGINT)
	go func() { <-signals; mygo.RunOnMain(func() { a.quit(false) }) }()
	if err := mygo.App.Run(); err != nil {
		log.Fatal(err)
	}
	signal.Stop(signals)
	cancel()
}
