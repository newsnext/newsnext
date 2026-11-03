package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"net/url"
	"slices"
	"strings"

	"github.com/egoist/mygo"
)

type DesktopNavigationRequest struct {
	Revision uint64 `json:"revision"`
	Href     string `json:"href"`
}

var DesktopNavigationRequested = mygo.NewEvent[DesktopNavigationRequest]("desktopNavigationRequested")

func appRoute(value string) bool {
	u, err := url.Parse(value)
	return err == nil && u.Scheme == "" && u.Host == "" && strings.HasPrefix(u.Path, "/") && !strings.HasPrefix(u.Path, "//") && !strings.Contains(u.Path, `\`)
}

func deepLinkRoute(value, scheme string) (string, error) {
	u, err := url.Parse(value)
	if err != nil || scheme == "" || u.Scheme != scheme || u.User != nil || u.Opaque != "" || u.Host != "" {
		return "", errors.New("invalid NewsNext deep link")
	}
	u.Scheme = ""
	route := u.String()
	if !appRoute(route) {
		return "", errors.New("invalid NewsNext route")
	}
	return route, nil
}

func desktopOpenRoute(params json.RawMessage) (string, error) {
	if len(params) == 0 {
		return "", nil
	}
	var input struct {
		Route *string `json:"route"`
	}
	decoder := json.NewDecoder(bytes.NewReader(params))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&input); err != nil {
		return "", err
	}
	if input.Route == nil {
		return "", nil
	}
	if !appRoute(*input.Route) {
		return "", errors.New("invalid NewsNext route")
	}
	return *input.Route, nil
}

func (a *desktopApp) requestNavigation(href string) {
	a.navigation.Revision++
	a.navigation.Href = href
}

func (a *desktopApp) prepareDeepLinks(arguments []string) {
	var route string
	for _, argument := range arguments {
		if href, err := deepLinkRoute(argument, a.deepLinkScheme); err == nil {
			a.startupDeepLinks = append(a.startupDeepLinks, argument)
			route = href
		}
	}
	if route != "" {
		a.requested = true
		a.requestNavigation(route)
	}
}

func (a *desktopApp) openDeepLink(value string) error {
	// MyGo replays launch URLs after readiness; they were seeded before ownership forwarding.
	if index := slices.Index(a.startupDeepLinks, value); index >= 0 {
		a.startupDeepLinks = slices.Delete(a.startupDeepLinks, index, index+1)
		return nil
	}
	route, err := deepLinkRoute(value, a.deepLinkScheme)
	if err != nil || a.quitting {
		return err
	}
	a.requested = true
	a.requestNavigation(route)
	if a.instance != nil && !a.instance.owns() {
		return nil
	}
	a.showWindow()
	a.emitNavigationRequest()
	return nil
}

func (a *desktopApp) emitNavigationRequest() {
	if a.navigation.Href != "" && a.window != nil && a.state == "ready" && !a.quitting {
		_ = DesktopNavigationRequested.Emit(a.window, a.navigation)
	}
}

func (d *Desktop) GetNavigation() DesktopNavigationRequest {
	var value DesktopNavigationRequest
	appMain(func() { value = d.app.navigation })
	return value
}

func (d *Desktop) AcknowledgeNavigation(revision uint64) {
	appMain(func() {
		if d.app.navigation.Revision == revision {
			d.app.navigation.Href = ""
		}
	})
}
