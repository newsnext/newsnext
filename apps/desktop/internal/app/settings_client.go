package app

import (
	"context"
	"fmt"
	"time"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"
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
			Locale                  string `json:"localePreference"`
			Mode                    string `json:"themeMode"`
			Font                    string `json:"fontFamily"`
			FontSize                int    `json:"fontSize"`
			LayoutDensity           string `json:"layoutDensity"`
			TimelineScrollAnchoring bool   `json:"timelineScrollAnchoring"`
			IconColor               string `json:"appIconColor"`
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

var applySettingsAppearance = func(state settingsSnapshot) {
	locale := state.Settings.Appearance.Locale
	if locale == "system" {
		locale = ""
	}
	mygo.App.SetLocale(locale)
	mygo.Theme.SetSource(mygo.ThemeSource(state.Settings.Appearance.Mode))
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
	startupError                      string
	notificationError                 string
	notificationTestCancel            context.CancelFunc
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

// The window owns its drafts and operations; the shell owns the shared HTTP session.
func (a *desktopApp) startSettingsSession() {
	if a.settings == nil || a.backend == nil || a.backendState != "ready" {
		return
	}
	a.stopSettingsSession()
	s := a.settings
	parent := a.ctx
	if session := a.connections; session != nil {
		parent = session.ctx
	}
	s.ctx, s.cancel = context.WithCancel(parent)
	ctx := s.ctx
	s.busy, s.feedsLoading, s.feedsLoaded = false, false, false
	s.feedsSequence++
	s.feedsError, s.error = "", ""
	s.rpc = nativeRPC{}
	if session := a.connections; session != nil {
		if session.settingsLoaded {
			s.rpc = session.rpc
			s.receive(session.snapshot)
		}
		if session.webLoaded {
			s.port = fmt.Sprint(session.web.Port)
		}
	}
	a.invalidateSettings()
	go func() {
		fonts := systemFontFamilies()
		settingsMain(func() {
			if ctx.Err() != nil || a.settings != s || a.quitting {
				return
			}
			s.fonts = fonts
			a.invalidateSettings()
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
	applySettingsAppearance(state)
	s.app.invalidateSettings()
}

func (s *nativeSettings) receiveSettings(state settingsSnapshot) {
	s.app.receiveNativeSettings(state, true)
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
