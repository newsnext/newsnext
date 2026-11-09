package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"
	"newsnext/desktop/src/internal/protocol"
)

type settingsObject = map[string]any

type settingsSnapshot struct {
	Revision uint64 `json:"revision"`
	Data     struct {
		BoardOrder []string `json:"boardOrder"`
		Boards     map[string]struct {
			Name string `json:"name"`
		} `json:"boards"`
	} `json:"data"`
	Settings struct {
		Appearance struct {
			Locale    string `json:"localePreference"`
			Mode      string `json:"themeMode"`
			Font      string `json:"fontFamily"`
			FontSize  int    `json:"fontSize"`
			IconColor string `json:"appIconColor"`
		} `json:"appearance"`
		General struct {
			DefaultBoard *string `json:"defaultBoardId"`
			LinkOpening  string  `json:"linkOpening"`
			FeedIcon     struct {
				Source   string `json:"source"`
				Template string `json:"template"`
			} `json:"feedIcon"`
		} `json:"general"`
		Shortcuts map[string]*string `json:"shortcuts"`
	} `json:"settings"`
}
type settingsWebAccess struct {
	Port            int      `json:"port"`
	PortManaged     bool     `json:"portManaged"`
	Enabled         bool     `json:"enabled"`
	LAN             bool     `json:"lanAccess"`
	RequirePassword bool     `json:"requirePassword"`
	HasPassword     bool     `json:"hasPassword"`
	LocalAddress    string   `json:"localAddress"`
	Addresses       []string `json:"addresses"`
	Readonly        bool     `json:"readonly"`
	HostManaged     bool     `json:"hostManaged"`
}
type settingsBrowsers struct {
	Selected string `json:"selectedBrowserId"`
	Readonly bool   `json:"readonly"`
	Browsers []struct {
		ID        string `json:"id"`
		Browser   string `json:"browser"`
		Connected bool   `json:"connected"`
	} `json:"browsers"`
}
type settingsFeed struct {
	ID     string `json:"id"`
	Source struct {
		Title string `json:"title"`
	} `json:"source"`
	Metadata struct {
		Title       []any  `json:"title"`
		Description string `json:"description"`
	} `json:"metadata"`
}
type settingsRPC struct{ backend, token string }

func (r settingsRPC) request(ctx context.Context, path, method string, body io.Reader) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, method, r.backend+path, body)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+r.token)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-NewsNext-Client", "web")
	// The session was issued to the owned desktop process, never a LAN browser.
	return http.DefaultClient.Do(req)
}
func (r settingsRPC) call(ctx context.Context, method string, params any, target any) error {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	data, err := json.Marshal(settingsObject{"method": method, "params": params})
	if err != nil {
		return err
	}
	path := "/api/rpc"
	if method == "app.importData" {
		path = "/api/data/import"
	}
	res, err := r.request(ctx, path, http.MethodPost, bytes.NewReader(data))
	if err != nil {
		return err
	}
	defer res.Body.Close()
	var frame struct {
		Result json.RawMessage `json:"result"`
		Error  *struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	if err = json.NewDecoder(io.LimitReader(res.Body, 64<<20)).Decode(&frame); err != nil {
		return err
	}
	if frame.Error != nil {
		return errors.New(frame.Error.Message)
	}
	if res.StatusCode != 200 {
		return fmt.Errorf("HTTP %d", res.StatusCode)
	}
	if target != nil {
		return json.Unmarshal(frame.Result, target)
	}
	return nil
}

type settingsSessionSnapshot struct {
	state    settingsSnapshot
	web      settingsWebAccess
	browsers settingsBrowsers
}

func (r settingsRPC) read(ctx context.Context) (settingsSessionSnapshot, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	var snapshot settingsSessionSnapshot
	for _, read := range []struct {
		method string
		target any
	}{
		{"app.state", &snapshot.state}, {"app.webAccess", &snapshot.web}, {"app.connection", &snapshot.browsers},
	} {
		if err := r.call(ctx, read.method, settingsObject{}, read.target); err != nil {
			return snapshot, err
		}
	}
	return snapshot, nil
}

type nativeSettings struct {
	app                                         *desktopApp
	cancel                                      context.CancelFunc
	ctx                                         context.Context
	rpc                                         settingsRPC
	snapshot                                    settingsSnapshot
	loaded, busy                                bool
	error, notice                               string
	scroll                                      [5]ui.ScrollState
	fonts                                       []string
	search, template, password, port, recording string
	pendingPassword                             bool
	portTimer                                   *time.Timer
	portCancel                                  context.CancelFunc
	portSequence                                uint64
	checkedPort                                 int
	portAvailable                               bool
	portStatus                                  string
	web                                         settingsWebAccess
	browsers                                    settingsBrowsers
	feeds                                       []settingsFeed
	feedsLoaded, feedsLoading                   bool
	feedsError                                  string
	feedsSequence                               uint64
	exportSettings, exportBoards                bool
}

func (a *desktopApp) startSettingsSession() {
	if a.settings == nil || a.backend == nil || a.backendState != "ready" {
		return
	}
	a.stopSettingsSession()
	s, b := a.settings, a.backend
	s.ctx, s.cancel = context.WithCancel(a.ctx)
	ctx := s.ctx
	s.busy = true
	s.feedsLoading = false
	s.feedsError = ""
	s.loaded = false
	s.error = ""
	a.invalidateSettings()
	go func() {
		response, err := b.call(ctx, protocol.Message{Method: "connect"})
		if err == nil && response.Connection == nil {
			err = errors.New("Desktop connection is unavailable")
		}
		var rpc settingsRPC
		var snapshot settingsSessionSnapshot
		if err == nil {
			rpc = settingsRPC{response.Connection.Backend, response.Connection.Token}
			snapshot, err = rpc.read(ctx)
		}
		fonts := systemFontFamilies()
		settingsMain(func() {
			if ctx.Err() != nil || a.settings != s || a.backend != b || a.quitting {
				return
			}
			s.busy = false
			if err != nil {
				s.error = err.Error()
				a.invalidateSettings()
				return
			}
			s.rpc, s.web, s.browsers, s.fonts = rpc, snapshot.web, snapshot.browsers, fonts
			s.receive(snapshot.state)
			s.port = fmt.Sprint(snapshot.web.Port)
			go s.events(ctx, rpc, b)
		})
	}()
}
func (s *nativeSettings) receive(state settingsSnapshot) {
	if s.loaded && state.Revision < s.snapshot.Revision {
		return
	}
	if !s.loaded || s.template == s.snapshot.Settings.General.FeedIcon.Template {
		s.template = state.Settings.General.FeedIcon.Template
	}
	s.snapshot, s.loaded = state, true
	locale := state.Settings.Appearance.Locale
	if locale == "system" {
		locale = ""
	}
	mygo.App.SetLocale(locale)
	mygo.Theme.SetSource(mygo.ThemeSource(state.Settings.Appearance.Mode))
	if err := s.app.syncIconColor(state.Settings.Appearance.IconColor, state.Revision); err != nil {
		s.error = err.Error()
	}
	s.app.invalidateSettings()
}
func (s *nativeSettings) events(ctx context.Context, rpc settingsRPC, b *backend) {
	for ctx.Err() == nil {
		res, err := rpc.request(ctx, "/api/events", http.MethodGet, nil)
		if err == nil && res.StatusCode == 200 {
			// Refresh after every reconnect; events missed during a disconnect are not replayed.
			if snapshot, err := rpc.read(ctx); err == nil {
				settingsMain(func() {
					if ctx.Err() != nil {
						return
					}
					s.web, s.browsers = snapshot.web, snapshot.browsers
					s.feedsLoaded = false
					s.feedsSequence++
					s.receive(snapshot.state)
				})
			}
			scanner := bufio.NewScanner(res.Body)
			scanner.Buffer(make([]byte, 4096), 64<<20)
			for scanner.Scan() {
				line := scanner.Text()
				if !strings.HasPrefix(line, "data: ") {
					continue
				}
				var event struct {
					Name    string          `json:"name"`
					Payload json.RawMessage `json:"payload"`
				}
				if json.Unmarshal([]byte(strings.TrimPrefix(line, "data: ")), &event) != nil {
					continue
				}
				switch event.Name {
				case "state":
					var next settingsSnapshot
					if json.Unmarshal(event.Payload, &next) == nil {
						settingsMain(func() {
							if ctx.Err() == nil {
								s.receive(next)
							}
						})
					}
				case "browser.changed", "browser.selectionChanged":
					var next settingsBrowsers
					if rpc.call(ctx, "app.connection", settingsObject{}, &next) == nil {
						settingsMain(func() {
							if ctx.Err() == nil {
								s.browsers = next
								s.app.invalidateSettings()
							}
						})
					}
				case "daemon.statusChanged":
					var next settingsWebAccess
					if rpc.call(ctx, "app.webAccess", settingsObject{}, &next) == nil {
						settingsMain(func() {
							if ctx.Err() == nil {
								s.web = next
								s.app.invalidateSettings()
							}
						})
					}
				case "source.catalogChanged":
					settingsMain(func() {
						if ctx.Err() == nil {
							s.feedsLoaded = false
							s.feedsError = ""
							s.feedsSequence++
							s.app.invalidateSettings()
						}
					})
				case "daemon.webServerChanged":
					// Listener changes may invalidate the old URL. Obtain a fresh desktop session.
					settingsMain(func() {
						if ctx.Err() == nil {
							s.app.startSettingsSession()
						}
					})
				}
			}
			res.Body.Close()
		} else if res != nil {
			res.Body.Close()
		}
		// A closed stream may have lost the listener-change event. Refresh the
		// owned child's URL before retrying; never replay a settings mutation.
		if response, err := b.call(ctx, protocol.Message{Method: "connect"}); err == nil && response.Connection != nil {
			next := settingsRPC{response.Connection.Backend, response.Connection.Token}
			rpc = next
			settingsMain(func() {
				if ctx.Err() == nil {
					s.rpc = next
				}
			})
		}
		timer := time.NewTimer(time.Second)
		select {
		case <-ctx.Done():
			timer.Stop()
			return
		case <-timer.C:
		}
	}
}

// Operations have no optimistic durable state. Only revisioned daemon snapshots are adopted.
func (s *nativeSettings) run(operation func(context.Context, settingsRPC) error, done func()) {
	if s.busy || s.ctx == nil || s.ctx.Err() != nil {
		return
	}
	s.busy = true
	s.error = ""
	s.notice = ""
	ctx, rpc := s.ctx, s.rpc
	go func() {
		err := operation(ctx, rpc)
		settingsMain(func() {
			if ctx.Err() != nil || s.app.settings != s {
				return
			}
			s.busy = false
			if err != nil {
				s.error = err.Error()
			} else if done != nil {
				done()
			}
			s.app.invalidateSettings()
		})
	}()
}
func (s *nativeSettings) patch(category, key string, value any) {
	var state settingsSnapshot
	s.run(func(ctx context.Context, rpc settingsRPC) error {
		return rpc.call(ctx, "app.patchSettings", settingsObject{"patch": settingsObject{category: settingsObject{key: value}}}, &state)
	}, func() { s.receive(state) })
}
func (s *nativeSettings) loadFeeds() {
	if s.feedsLoading || s.feedsLoaded || s.feedsError != "" || s.ctx == nil {
		return
	}
	s.feedsLoading = true
	s.feedsError = ""
	ctx, rpc := s.ctx, s.rpc
	sequence := s.feedsSequence
	go func() {
		var feeds []settingsFeed
		err := rpc.call(ctx, "app.feedCatalog", settingsObject{}, &feeds)
		settingsMain(func() {
			if ctx.Err() != nil {
				return
			}
			s.feedsLoading = false
			if sequence != s.feedsSequence {
				s.app.invalidateSettings()
				return
			}
			if err != nil {
				s.feedsError = err.Error()
			} else {
				s.feeds, s.feedsLoaded = feeds, true
			}
			s.app.invalidateSettings()
		})
	}()
}
