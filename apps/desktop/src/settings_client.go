package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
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
		Desktop   preferences        `json:"desktop"`
	} `json:"settings"`
}

func (a *desktopApp) receiveSharedSettings(state settingsSnapshot) error {
	a.receivePreferences(state)
	return a.syncIconColor(state.Settings.Appearance.IconColor, state.Revision)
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
type nativeSettings struct {
	app                               *desktopApp
	cancel                            context.CancelFunc
	ctx                               context.Context
	rpc                               nativeRPC
	snapshot                          settingsSnapshot
	loaded, busy                      bool
	error                             string
	scroll                            [len(settingsTabs)]ui.ScrollState
	fonts                             []string
	search, template, port, recording string
	portTimer                         *time.Timer
	portCancel                        context.CancelFunc
	portSequence                      uint64
	checkedPort                       int
	portAvailable                     bool
	portStatus                        string
	feeds                             []settingsFeed
	feedsLoaded, feedsLoading         bool
	feedsError                        string
	feedsSequence                     uint64
	exportSettings, exportBoards      bool
}

func (a *desktopApp) startSettingsSession() {
	if a.settings == nil || a.backend == nil || a.backendState != "ready" {
		return
	}
	a.stopSettingsSession()
	s, b := a.settings, a.backend
	s.ctx, s.cancel = context.WithCancel(a.ctx)
	ctx := s.ctx
	s.busy = false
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
		var rpc nativeRPC
		if err == nil {
			rpc = nativeRPC{response.Connection.Backend, response.Connection.Token}
		}
		fonts := systemFontFamilies()
		settingsMain(func() {
			if ctx.Err() != nil || a.settings != s || a.backend != b || a.quitting {
				return
			}
			if err != nil {
				s.error = err.Error()
				a.invalidateSettings()
				return
			}
			s.rpc, s.fonts = rpc, fonts
			if a.connections != nil && a.connections.webLoaded {
				s.port = fmt.Sprint(a.connections.web.Port)
			}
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
	if err := s.app.receiveSharedSettings(state); err != nil {
		s.error = err.Error()
	}
	s.app.invalidateSettings()
}

func (s *nativeSettings) receiveSettings(state settingsSnapshot) {
	// The stream is ordered after the initial snapshot. A mutation response can
	// arrive ahead of a Board event, so adopt it only against the matching base.
	if !s.loaded || state.Revision != s.snapshot.Revision+1 {
		return
	}
	state.Data = s.snapshot.Data
	s.receive(state)
}

func (s *nativeSettings) events(ctx context.Context, rpc nativeRPC, b *backend) {
	rpc.watch(ctx, b, func(current nativeRPC) error {
		var snapshot settingsSnapshot
		if err := current.call(ctx, "app.state", settingsObject{}, &snapshot); err != nil {
			return err
		}
		settingsMain(func() {
			if ctx.Err() != nil {
				return
			}
			s.rpc, s.error = current, ""
			s.feedsLoaded = false
			s.feedsSequence++
			s.receive(snapshot)
		})
		return nil
	}, func(_ nativeRPC, event nativeEvent) error {
		switch event.Name {
		case "state", "settings.changed":
			var next settingsSnapshot
			if err := json.Unmarshal(event.Payload, &next); err != nil {
				return err
			}
			settingsMain(func() {
				if ctx.Err() != nil {
					return
				}
				if event.Name == "settings.changed" {
					s.receiveSettings(next)
				} else {
					s.receive(next)
				}
			})
		case "source.catalogChanged":
			settingsMain(func() {
				if ctx.Err() == nil {
					s.feedsLoaded = false
					s.feedsError = ""
					s.feedsSequence++
					s.app.invalidateSettings()
				}
			})
		}
		return nil
	}, func(err error) {
		settingsMain(func() {
			if ctx.Err() == nil {
				s.rpc = nativeRPC{}
				if err != nil {
					s.error = err.Error()
				}
				s.app.invalidateSettings()
			}
		})
	})
}

// Operations have no optimistic durable state. Only revisioned daemon snapshots are adopted.
func (s *nativeSettings) run(operation func(context.Context, nativeRPC) error, done func()) {
	if !s.loaded || s.busy || s.ctx == nil || s.ctx.Err() != nil || s.rpc.backend == "" {
		return
	}
	s.busy = true
	s.error = ""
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
	s.run(func(ctx context.Context, rpc nativeRPC) error {
		return rpc.call(ctx, "app.patchSettings", settingsObject{"patch": settingsObject{category: settingsObject{key: value}}}, &state)
	}, func() { s.receiveSettings(state) })
}
func (s *nativeSettings) loadFeeds() {
	if s.feedsLoading || s.feedsLoaded || s.feedsError != "" || s.ctx == nil || s.rpc.backend == "" {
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
