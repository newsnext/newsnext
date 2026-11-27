package app

import (
	"context"
	"errors"
	"fmt"
	daemonruntime "newsnext/server/runtime"
	"os"
	"time"

	"github.com/MoeForge/moego/json"
	"newsnext/desktop/internal/control"
)

var errForwarded = errors.New("opened existing desktop instance")

func backendAlive(b *backend) bool {
	if b == nil {
		return false
	}
	select {
	case <-b.done:
		return false
	default:
		return true
	}
}

func (a *desktopApp) backendBusy() bool {
	return a.backendState == "starting" || a.backendState == "restarting"
}

func (a *desktopApp) startBackend()   { a.connectBackend(false, false) }
func (a *desktopApp) restartBackend() { a.connectBackend(false, true) }

func (a *desktopApp) connectBackend(connectOnly, restart bool) {
	if a.quitting || a.backendBusy() {
		return
	}
	a.radar.Connection = nil
	a.stopConnectionsSession()
	previous := a.backend
	var b *backend
	b = newBackend(func(message control.Connection) { a.control(b, message) })
	b.background = !a.requested && !a.settingsRequested
	b.resume = restart || previous != nil && !connectOnly
	b.root, b.restart, b.connectOnly = a.root, restart, connectOnly
	a.backend, a.backendState = b, "starting"
	if previous != nil {
		a.backendState = "restarting"
	}
	a.started, a.ready = make(chan struct{}), make(chan struct{})
	started, ready := a.started, a.ready
	a.refreshTray()
	go func() {
		if previous != nil {
			previous.close()
		}
		connection, err := b.start(a.ctx, a.resources)
		if err == nil {
			var params json.RawMessage
			appMain(func() {
				if a.pendingRssRoute != "" {
					params, _ = json.Marshal(map[string]string{"route": a.pendingRssRoute})
				} else if a.settingsRequested {
					params, _ = json.Marshal(map[string]string{"route": "/settings/" + a.settingsTab})
				} else if a.navigation.Href != "" {
					params, _ = json.Marshal(map[string]string{"route": a.navigation.Href})
				}
			})
			owned, attachErr := a.instance.attach(a.ctx, connection.Endpoint, b.background, params, a.nativeRequest)
			if attachErr != nil {
				err = attachErr
			} else if !owned {
				err = errForwarded
			}
			if err != nil {
				b.close()
			}
		}
		close(started)
		appMain(func() {
			defer close(ready)
			if a.backend != b || a.quitting {
				return
			}
			if errors.Is(err, errForwarded) {
				a.quit()
			} else if err != nil {
				if a.instance != nil && a.instance.owns() {
					a.backendFailed(err)
					go a.reconnectServer(b)
				} else {
					a.report(err)
					a.quit()
				}
			} else {
				a.connection = connection
				a.backendState, a.backendError = "ready", ""
				a.startConnectionsSession()
				a.refreshTray()
				if a.window != nil && previous != nil {
					a.reloadWindow()
				}
				if a.settingsWindow != nil {
					a.startSettingsSession()
				} else if a.settingsRequested {
					a.showSettings()
				}
				a.openRequestedRoute()
			}
		})
		if err == nil {
			<-b.done
			appMain(func() {
				if a.backend == b && !a.quitting {
					failure := errors.New("NewsNext Server stopped")
					a.backendFailed(failure)
					go a.reconnectServer(b)
				}
			})
		}
	}()
}

func (a *desktopApp) backendFailed(err error) {
	a.radar.Connection = nil
	a.stopConnectionsSession()
	a.backendState, a.backendError = "failed", err.Error()
	a.connection.Backend, a.connection.Token, a.connection.PID = "", "", 0
	a.stopRenderTimer()
	a.stopSettingsSession()
	if a.settingsWindow != nil {
		a.settings.error = err.Error()
		a.settings.busy = false
		a.invalidateSettings()
	}
	if a.window != nil {
		a.state = "failed"
	}
	fmt.Fprintln(os.Stderr, err)
	a.refreshTray()
}

func (a *desktopApp) reloadWindow() {
	if a.window == nil {
		return
	}
	a.document = ""
	a.waitForRender()
	a.window.Page().Reload()
}

func (a *desktopApp) nativeRequest(ctx context.Context, method string, params json.RawMessage) (*control.Status, error) {
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	var route string
	if method == "open" {
		var err error
		route, err = desktopOpenRoute(params)
		if err != nil {
			return nil, err
		}
	}
	var wait <-chan struct{}
	var status *control.Status
	var requestError error
	appMain(func() {
		if ctx.Err() != nil || a.quitting {
			requestError = errDesktopClosing
			return
		}
		switch method {
		case "open":
			if a.backendState == "failed" {
				a.startBackend()
			}
			if route != "" {
				a.queueDeepLinkRoute(route)
			} else {
				a.requested = true
				a.pendingRssRoute = ""
			}
			a.openRequestedRoute()
		case "radar":
			var connection Connection
			if err := json.Unmarshal(params, &connection); err != nil {
				requestError = errors.New("invalid Radar connection")
			} else {
				requestError = a.openRadar(connection)
			}
		case "background":
			if a.backendState == "failed" {
				requestError = errors.New("NewsNext backend is unavailable. Open NewsNext or run newsnext start to retry.")
			}
		case "status":
		default:
			requestError = errors.New("unknown desktop command")
		}
		if a.backendBusy() && method == "open" {
			wait = a.ready
		}
		status = a.status()
	})
	if requestError != nil || wait == nil {
		return status, requestError
	}
	select {
	case <-wait:
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	appMain(func() {
		status = a.status()
		if a.quitting {
			requestError = errDesktopClosing
		} else if a.backendState != "ready" {
			requestError = errors.New(a.backendError)
		}
	})
	return status, requestError
}

func (a *desktopApp) reconnectServer(previous *backend) {
	ticker := time.NewTicker(500 * time.Millisecond)
	defer ticker.Stop()
	for {
		select {
		case <-a.ctx.Done():
			return
		case <-ticker.C:
			active := false
			appMain(func() { active = !a.quitting && a.backend == previous && !a.backendBusy() })
			if !active {
				return
			}
			ctx, cancel := context.WithTimeout(a.ctx, time.Second)
			client, _, err := daemonruntime.Connect(ctx, a.root, nil)
			cancel()
			if err != nil {
				continue
			}
			client.Close()
			appMain(func() {
				if !a.quitting && a.backend == previous {
					a.connectBackend(true, false)
				}
			})
			return
		}
	}
}
