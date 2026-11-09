package main

import (
	"context"
	"errors"
	"maps"
	"math"
)

type preferences struct {
	Zoom        float64         `json:"zoom"`
	ReaderSites map[string]bool `json:"readerSites"`
}

var patchDesktopPreferences = func(ctx context.Context, rpc nativeRPC, patch settingsObject, state *settingsSnapshot) error {
	return rpc.call(ctx, "app.patchSettings", settingsObject{"patch": settingsObject{"desktop": patch}}, state)
}

func (a *desktopApp) receivePreferences(state settingsSnapshot) {
	if a.preferencesLoaded && state.Revision < a.preferencesRevision {
		return
	}
	p := state.Settings.Desktop
	if p.Zoom < .5 || p.Zoom > 2 {
		return
	}
	a.preferencesLoaded, a.preferencesRevision = true, state.Revision
	a.confirmedPreferences = preferences{Zoom: p.Zoom, ReaderSites: maps.Clone(p.ReaderSites)}
	if !a.preferencesBusy {
		a.applyPreferences(a.confirmedPreferences)
	}
}
func (a *desktopApp) applyPreferences(p preferences) {
	readerChanged := a.peek != nil && a.readerSites[a.peek.reader.site] != p.ReaderSites[a.peek.reader.site]
	zoomChanged := a.zoom != p.Zoom
	a.zoom, a.readerSites = p.Zoom, maps.Clone(p.ReaderSites)
	if zoomChanged && a.window != nil {
		a.window.Page().SetZoomFactor(a.zoom)
	}
	if readerChanged && a.peek.window != nil {
		a.peek.applyReader()
		a.peek.window.Invalidate()
	}
}
func (a *desktopApp) setZoom(value float64) error {
	if math.IsNaN(value) || math.IsInf(value, 0) {
		return errors.New("invalid zoom")
	}
	value = math.Max(.5, math.Min(2, math.Round(value*10)/10))
	if err := a.savePreferences(settingsObject{"zoom": value}); err != nil {
		return err
	}
	a.zoom = value
	if a.window != nil {
		a.window.Page().SetZoomFactor(value)
	}
	return nil
}
func (a *desktopApp) setReaderSite(site string, enabled bool) error {
	if site == "" {
		return errors.New("reader preferences require a website")
	}
	if a.readerSites[site] == enabled {
		return nil
	}
	sites := maps.Clone(a.readerSites)
	if sites == nil {
		sites = map[string]bool{}
	}
	if enabled {
		sites[site] = true
	} else {
		delete(sites, site)
	}
	if err := a.savePreferences(settingsObject{"readerSites": sites}); err != nil {
		return err
	}
	a.readerSites = sites
	return nil
}
func (a *desktopApp) savePreferences(patch settingsObject) error {
	if a.quitting || !a.preferencesLoaded || a.connection.Backend == "" || a.ctx == nil {
		return errors.New("Desktop settings are unavailable")
	}
	if a.pendingPreferences == nil {
		a.pendingPreferences = patch
	} else {
		// Keep one pending patch while the current write is in flight.
		for key, value := range patch {
			a.pendingPreferences[key] = value
		}
	}
	a.flushPreferences()
	return nil
}
func (a *desktopApp) flushPreferences() {
	if a.preferencesBusy || a.pendingPreferences == nil || a.quitting {
		return
	}
	a.preferencesBusy = true
	patch := a.pendingPreferences
	a.pendingPreferences = nil
	rpc := nativeRPC{a.connection.Backend, a.connection.Token}
	go func() {
		var state settingsSnapshot
		err := patchDesktopPreferences(a.ctx, rpc, patch, &state)
		appMain(func() {
			if a.quitting {
				return
			}
			if err == nil {
				a.receivePreferences(state)
			}
			a.preferencesBusy = false
			if err != nil {
				// A transport failure has an unknown commit outcome; never replay it.
				a.pendingPreferences = nil
				a.applyPreferences(a.confirmedPreferences)
				a.report(err)
			} else if a.pendingPreferences == nil {
				a.applyPreferences(a.confirmedPreferences)
			}
			a.flushPreferences()
		})
	}()
}
