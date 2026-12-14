package app

import (
	"testing"
	"time"
)

func TestDeepLinkDestinationsAndEnvironmentIsolation(t *testing.T) {
	for _, scheme := range []string{"newsnext", "newsnext-dev"} {
		for _, route := range []string{"/", "/?layer=next", "/settings/connections", "/board/main?layer=now", "/board/main?layer=next", "/board/name%20with%20spaces?layer=next#card", "/future/page?value=one%26two"} {
			value := scheme + "://" + route
			if href, err := deepLinkRoute(value, scheme); err != nil || href != route {
				t.Errorf("%s: got %q, %v", value, href, err)
			}
		}
	}
	for _, value := range []string{"newsnext://rss?add_feed=https://example.com/rss", "https://settings/connections", "newsnext-dev:///", "newsnext://board/main", "newsnext://user@open", "newsnext://open:123", "newsnext:open", "newsnext:///%zz", "newsnext:////example.com", "newsnext:///%2Fexample.com", "newsnext:///%5Cexample.com", "newsnext://rss:123?add_feed=https://example.com/rss", "newsnext://rss.evil?add_feed=https://example.com/rss", "newsnext://user@rss?add_feed=https://example.com/rss", "newsnext://rss/path?add_feed=https://example.com/rss"} {
		if _, err := deepLinkRoute(value, "newsnext"); err == nil {
			t.Errorf("invalid deep link accepted: %s", value)
		}
	}
}

func TestDeepLinkOpensLatestRouteInBrowser(t *testing.T) {
	a := settingsTest(t)
	a.deepLinkScheme = "newsnext-dev"
	link := "newsnext-dev:///board/latest?layer=next#card"
	if err := a.openDeepLink("newsnext-dev:///board/main?layer=now"); err != nil {
		t.Fatal(err)
	}
	if err := a.openDeepLink(link); err != nil || !a.requested || a.pendingRoute == "" {
		t.Fatal("cold launch lost the Board route", err)
	}
	if err := a.openDeepLink("newsnext:///settings/data"); err == nil {
		t.Fatal("a different environment changed the pending destination")
	}
	opened := make(chan string, 2)
	oldOpen := openWebExternal
	t.Cleanup(func() { openWebExternal = oldOpen })
	openWebExternal = func(address string) error { opened <- address; return nil }
	a.backendState = "ready"
	a.connections = &nativeConnectionsSession{webLoaded: true, web: webAccessSettings{Enabled: true, LocalAddress: "http://127.0.0.1:7332"}}
	a.openRequestedRoute()
	a.openRequestedRoute()
	select {
	case address := <-opened:
		if address != "http://127.0.0.1:7332/board/latest?layer=next#card" {
			t.Fatalf("Board route changed: %s", address)
		}
	case <-time.After(time.Second):
		t.Fatal("browser did not open")
	}
	if a.requested || a.pendingRoute != "" {
		t.Fatal("dispatched route is still pending")
	}
}

func TestStartupDeepLinksAreSeededOnceAndLaterActivationsRemainAvailable(t *testing.T) {
	a := settingsTest(t)
	a.deepLinkScheme = "newsnext-dev"
	first := "newsnext-dev:///settings/connections"
	last := "newsnext-dev:///board/main?layer=next"
	a.prepareDeepLinks([]string{"--flag", "newsnext:///board/other", first, first, last})
	seed := a.pendingRoute
	if !a.requested || seed != "/board/main?layer=next" {
		t.Fatal("startup did not seed only the latest valid route")
	}
	for _, value := range []string{first, first, last} {
		if err := a.openDeepLink(value); err != nil || a.pendingRoute != seed {
			t.Fatal("MyGo replayed a seeded startup route", err)
		}
	}
	if len(a.startupDeepLinks) != 0 {
		t.Fatal("startup replay markers were retained")
	}
	a.pendingRoute = ""
	if err := a.openDeepLink(last); err != nil || a.pendingRoute != seed {
		t.Fatal("a later activation of the same link was discarded", err)
	}
}

func TestSettingsOnlyDeepLinkOpensNativeDestinationWithoutMainPage(t *testing.T) {
	for _, scheme := range []string{"newsnext", "newsnext-dev"} {
		a := settingsTest(t)
		a.deepLinkScheme = scheme
		a.requested = true
		a.prepareDeepLinks([]string{scheme + ":///settings/connections"})
		if a.requested || !a.settingsRequested || a.settingsTab != "connections" || a.pendingRoute != "" {
			t.Fatal("cold settings link was routed through the main page")
		}
		// The OS replay is consumed; a later settings activation stays native.
		if err := a.openDeepLink(scheme + ":///settings/connections"); err != nil {
			t.Fatal(err)
		}
		if err := a.openDeepLink(scheme + ":///settings/appearance"); err != nil {
			t.Fatal(err)
		}
		if a.requested || !a.settingsRequested || a.settingsTab != "appearance" {
			t.Fatal("settings activation opened the main page")
		}
		if err := a.openDeepLink(scheme + ":///settings/about"); err != nil || a.settingsTab != "about" || a.requested {
			t.Fatal("About did not open its native destination", err)
		}
		if err := a.openDeepLink(scheme + ":///settings/shortcuts"); err != nil || a.settingsTab != "shortcuts" || a.requested {
			t.Fatal("Shortcuts did not open its native destination", err)
		}
		a.queueDeepLinkRoute("/board/main?layer=next")
		if !a.requested || a.settingsRequested || a.pendingRoute != "/board/main?layer=next" {
			t.Fatal("Board navigation retained a pending settings request")
		}
	}
	for _, href := range []string{"/settings/unknown", "/settings/general?layer=next", "/settings/general#card", "/board/main?layer=next", "/?settings=general", "https://example.com/settings/general"} {
		if _, ok := settingsRoute(href); ok {
			t.Fatalf("unrelated route intercepted: %s", href)
		}
	}
}
