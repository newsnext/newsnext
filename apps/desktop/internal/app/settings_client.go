package app

import (
	"context"
	"slices"
	"time"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"
	daemonprotocol "newsnext/server/protocol"
)

type settingsObject = map[string]any

type settingsSnapshot struct {
	Revision uint64 `json:"revision"`
	Data     struct {
		BoardOrder []string                    `json:"boardOrder"`
		Boards     map[string]settingsBoard    `json:"boards"`
		LiveCards  map[string]settingsLiveCard `json:"liveCards"`
	} `json:"data"`
	Settings struct {
		Appearance daemonprotocol.AppearanceSettings `json:"appearance"`
		General    struct {
			BlockRules   []blockRule `json:"blockRules"`
			DefaultBoard *string     `json:"defaultBoardId"`
			FeedIcon     struct {
				Source   string `json:"source"`
				Template string `json:"template"`
			} `json:"feedIcon"`
		} `json:"general"`
		Shortcuts map[string]*string `json:"shortcuts"`
	} `json:"settings"`
}

var applySettingsAppearance = func(state settingsSnapshot) {
	locale := state.Settings.Appearance.LocalePreference
	if locale == "system" {
		locale = ""
	}
	mygo.App.SetLocale(locale)
	mygo.Theme.SetSource(mygo.ThemeSource(state.Settings.Appearance.ThemeMode))
}

type nativeSettings struct {
	app                                    *desktopApp
	cancel                                 context.CancelFunc
	ctx                                    context.Context
	rpc                                    *ui.Signal[nativeRPC]
	busy                                   *ui.Signal[bool]
	error, startupError, notificationError *ui.Signal[string]
	notificationPending                    *ui.Signal[bool]
	notificationTestCancel                 context.CancelFunc
	tab                                    *ui.Signal[int]
	expandedSidebar                        *ui.Memo[bool]
	scroll                                 [len(settingsTabs)]*ui.ScrollState
	fonts                                  *ui.Signal[[]string]
	proxyMode, proxyURL                    *ui.Signal[string]
	template, port, recording              *ui.Signal[string]
	portTimer                              *time.Timer
	portCancel                             context.CancelFunc
	portSequence                           uint64
	portResult                             *ui.Signal[settingsPortResult]

	storage       storageSettings
	iconColor     *ui.Signal[string]
	startup       *ui.Signal[settingsStartup]
	notifications *ui.Store[map[string]bool]
	connections   *ui.Store[settingsConnections]
}

type settingsStartup struct {
	login  bool
	silent string
}

func newNativeSettings(a *desktopApp) *nativeSettings {
	s := &nativeSettings{
		app: a, rpc: ui.NewSignal(nativeRPC{}),
		busy:  ui.NewSignal(false),
		error: ui.NewSignal(""), startupError: ui.NewSignal(""), notificationError: ui.NewSignal(""), notificationPending: ui.NewSignal(false),
		tab:       ui.NewSignal(max(0, settingsTabIndex(a.settingsTab))),
		fonts:     ui.NewSignalFunc([]string(nil), slices.Equal),
		proxyMode: ui.NewSignal("environment"), proxyURL: ui.NewSignal(""),
		template: ui.NewSignal(a.settingsSnapshot.Peek().Settings.General.FeedIcon.Template), port: ui.NewSignal(""), recording: ui.NewSignal(""),
		portResult: ui.NewSignal(settingsPortResult{}),

		storage:       newStorageSettings(),
		iconColor:     ui.NewSignal(a.selectedIconColor()),
		startup:       ui.NewSignal(settingsStartup{a.openAtLogin, a.startup.SilentStart}),
		notifications: ui.NewStore(settingsNotificationValues(a)),
		connections:   ui.NewStore(a.settingsConnections()),
	}
	if session := a.connections; session != nil && session.webLoaded {
		s.receiveWeb(webAccessSettings{}, session.web)
	}
	for i := range s.scroll {
		s.scroll[i] = ui.NewScrollState()
	}
	return s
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
	s.busy.Set(false)
	s.storage.cleaning.Set(false)
	s.storage.loading.Set(false)
	s.error.Set("")
	if session := a.connections; session != nil {
		if session.hasSnapshot {
			s.rpc.Set(session.rpc)
		}
	}
	go func() {
		fonts := systemFontFamilies()
		settingsMain(func() {
			if ctx.Err() != nil || a.settings != s || a.quitting {
				return
			}
			s.fonts.Set(fonts)
		})
	}()
}

// Operations have no optimistic durable state. Only revisioned daemon snapshots are adopted.
func (s *nativeSettings) run(operation func(context.Context, nativeRPC) error, done func()) {
	if !s.app.settingsLoaded.Peek() || s.busy.Peek() || s.ctx == nil || s.ctx.Err() != nil || s.rpc.Peek().backend == "" {
		return
	}
	s.busy.Set(true)
	s.error.Set("")
	ctx, rpc := s.ctx, s.rpc.Peek()
	go func() {
		err := operation(ctx, rpc)
		settingsMain(func() {
			if ctx.Err() != nil || s.app.settings != s {
				return
			}
			s.busy.Set(false)
			if err != nil {
				s.error.Set(err.Error())
			} else if done != nil {
				done()
			}
		})
	}()
}
func (s *nativeSettings) patch(category, key string, value any) {
	s.patchThen(category, key, value, nil)
}

func (s *nativeSettings) patchThen(category, key string, value any, done func()) {
	var state settingsSnapshot
	s.run(func(ctx context.Context, rpc nativeRPC) error {
		return rpc.call(ctx, "app.patchSettings", settingsObject{"patch": settingsObject{category: settingsObject{key: value}}}, &state)
	}, func() {
		s.app.receiveNativeSettings(state, true)
		if done != nil {
			done()
		}
	})
}
