package main

import (
	"encoding/json"
	"errors"
	"maps"
	"math"
	"os"
	"path/filepath"
)

type preferences struct {
	Zoom        float64         `json:"zoom"`
	IconColor   string          `json:"iconColor"`
	ReaderSites map[string]bool `json:"readerSites,omitempty"`
}

func (a *desktopApp) loadPreferences() {
	data, err := os.ReadFile(filepath.Join(a.connection.Root, "runtime", "desktop", "window.json"))
	var p preferences
	if err == nil && json.Unmarshal(data, &p) == nil {
		a.readerSites = p.ReaderSites
		if p.Zoom >= .5 && p.Zoom <= 2 {
			a.zoom = p.Zoom
		}
		if appIcon(p.IconColor) != nil {
			a.iconColor = p.IconColor
		}
	}
}

func (a *desktopApp) setZoom(value float64) error {
	previous := a.zoom
	a.zoom = math.Max(.5, math.Min(2, math.Round(value*10)/10))
	if a.window != nil {
		a.window.Page().SetZoomFactor(a.zoom)
	}
	if err := a.savePreferences(); err != nil {
		a.zoom = previous
		if a.window != nil {
			a.window.Page().SetZoomFactor(previous)
		}
		return err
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
	previous := a.readerSites
	a.readerSites = maps.Clone(previous)
	if enabled {
		if a.readerSites == nil {
			a.readerSites = make(map[string]bool)
		}
		a.readerSites[site] = true
	} else {
		delete(a.readerSites, site)
	}
	if err := a.savePreferences(); err != nil {
		a.readerSites = previous
		return err
	}
	return nil
}

func (a *desktopApp) savePreferences() error {
	p := preferences{Zoom: a.zoom, IconColor: a.selectedIconColor(), ReaderSites: a.readerSites}
	path := filepath.Join(a.connection.Root, "runtime", "desktop", "window.json")
	// Preference writes are serialized on the native event thread.
	data, err := json.Marshal(p)
	if err == nil {
		err = os.MkdirAll(filepath.Dir(path), 0o700)
	}
	if err == nil {
		err = os.WriteFile(path+".tmp", data, 0o600)
	}
	if err == nil {
		err = os.Rename(path+".tmp", path)
	}
	return err
}
