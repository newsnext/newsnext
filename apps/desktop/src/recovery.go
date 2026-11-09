package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"

	"newsnext/desktop/src/internal/protocol"
)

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

func (a *desktopApp) startBackend() {
	if a.quitting || a.backendBusy() {
		return
	}
	a.radar.Connection = nil
	a.stopConnectionsSession()
	previous := a.backend
	var b *backend
	b = newBackend(func(message protocol.Message) { a.control(b, message) })
	b.background = !a.requested && !a.settingsRequested
	a.backend, a.backendState = b, "starting"
	if previous != nil {
		a.backendState = "restarting"
	}
	a.started, a.ready = make(chan struct{}), make(chan struct{})
	started, ready := a.started, a.ready
	a.refreshTray()
	go func() {
		if previous != nil {
			previous.close(false)
		}
		connection, err := b.start(a.ctx, a.resources)
		if err != nil {
			b.close(false)
		}
		close(started)
		appMain(func() {
			defer close(ready)
			if a.backend != b || a.quitting {
				return
			}
			if errors.Is(err, errForwarded) {
				a.quit(false)
			} else if err != nil {
				if b.background {
					if _, paused := os.Stat(desktopPausePath(a.root)); paused == nil {
						a.quit(false)
						return
					}
				}
				if a.instance != nil && a.instance.owns() {
					a.backendFailed(err)
				} else {
					a.report(err)
					a.quit(false)
				}
			} else {
				a.connection = connection
				a.backendState, a.backendError = "ready", ""
				a.loadSharedIcon(b)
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
					if b.exitError != nil {
						failure = fmt.Errorf("NewsNext Server stopped: %w", b.exitError)
					}
					a.backendFailed(failure)
				}
			})
		}
	}()
}

func (a *desktopApp) loadSharedIcon(b *backend) {
	rpc := nativeRPC{a.connection.Backend, a.connection.Token}
	go func() {
		var state settingsSnapshot
		err := rpc.call(a.ctx, "app.state", settingsObject{}, &state)
		appMain(func() {
			if a.backend != b || a.quitting || a.backendState != "ready" {
				return
			}
			if err == nil {
				err = a.syncIconColor(state.Settings.Appearance.IconColor, state.Revision)
			}
			if err != nil {
				a.report(err)
			}
		})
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

func (a *desktopApp) nativeRequest(ctx context.Context, method string, params json.RawMessage) (*protocol.Status, error) {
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
	var status *protocol.Status
	var requestError error
	appMain(func() {
		if ctx.Err() != nil || a.quitting {
			requestError = errDesktopClosing
			return
		}
		switch method {
		case "open":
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
		case "restart":
			a.startBackend()
		case "background":
			if a.backendState == "failed" {
				requestError = errors.New("NewsNext backend is unavailable. Open NewsNext or run newsnext start to retry.")
			}
		case "status":
		case "stop":
			a.quit(true)
		default:
			requestError = errors.New("unknown desktop command")
		}
		if a.backendBusy() && (method == "open" || method == "restart") {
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
