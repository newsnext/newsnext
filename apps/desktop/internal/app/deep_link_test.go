package app

import "testing"

func TestDeepLinkDestinationsAndEnvironmentIsolation(t *testing.T) {
	for _, scheme := range []string{"newsnext", "newsnext-dev"} {
		for _, route := range []string{"/", "/?layer=next", "/settings/webAccess", "/board/main?layer=now", "/board/main?layer=next", "/board/name%20with%20spaces?layer=next#card", "/future/page?value=one%26two"} {
			value := scheme + "://" + route
			if href, err := deepLinkRoute(value, scheme); err != nil || href != route {
				t.Errorf("%s: got %q, %v", value, href, err)
			}
		}
	}
	for _, value := range []string{"newsnext://rss", "newsnext://rss?add_feed=javascript:alert(1)", "newsnext://rss?add_feed=https://a.test&add_feed=https://b.test", "newsnext://rss?add_feed=https://user@a.test", "https://settings/webAccess", "newsnext-dev:///", "newsnext://board/main", "newsnext://user@open", "newsnext://open:123", "newsnext:open", "newsnext:///%zz", "newsnext:////example.com", "newsnext:///%2Fexample.com", "newsnext:///%5Cexample.com", "newsnext://rss:123?add_feed=https://example.com/rss", "newsnext://rss.evil?add_feed=https://example.com/rss", "newsnext://user@rss?add_feed=https://example.com/rss", "newsnext://rss/path?add_feed=https://example.com/rss"} {
		if _, err := deepLinkRoute(value, "newsnext"); err == nil {
			t.Errorf("invalid deep link accepted: %s", value)
		}
	}
}

func TestDeepLinkOpensLatestRouteInMainWindow(t *testing.T) {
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
	var opened []string
	show := func(_ string, address string, navigate bool) {
		if !navigate {
			t.Fatal("explicit route lost")
		}
		opened = append(opened, address)
	}
	a.backendState = "ready"
	a.connections = &nativeConnectionsSession{webLoaded: true, web: webAccessSettings{Enabled: true, LocalAddress: "http://localhost:7332"}}
	a.dispatchRoute(show, nil)
	a.dispatchRoute(show, nil)
	if len(opened) != 1 || opened[0] != "http://localhost:7332/board/latest?layer=next#card" {
		t.Fatal("unexpected main window routes", opened)
	}
	if a.requested || a.pendingRoute != "" {
		t.Fatal("dispatched route is still pending")
	}
}

func TestStartupDeepLinksAreSeededOnceAndLaterActivationsRemainAvailable(t *testing.T) {
	a := settingsTest(t)
	a.deepLinkScheme = "newsnext-dev"
	first := "newsnext-dev:///settings/webAccess"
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
		a.prepareDeepLinks([]string{scheme + ":///settings/webAccess"})
		if a.requested || !a.settingsRequested || a.settingsTab != "webAccess" || a.pendingRoute != "" {
			t.Fatal("cold settings link was routed through the main page")
		}
		// The OS replay is consumed; a later settings activation stays native.
		if err := a.openDeepLink(scheme + ":///settings/webAccess"); err != nil {
			t.Fatal(err)
		}
		if err := a.openDeepLink(scheme + ":///settings/developer"); err != nil || a.settingsTab != "developer" || a.requested {
			t.Fatal("Advanced did not open its native destination")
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

func TestMainWindowActivationPreservesPage(t *testing.T) {
	a := settingsTest(t)
	a.backendState = "ready"
	a.connections = &nativeConnectionsSession{webLoaded: true, web: webAccessSettings{Enabled: true, LocalAddress: "http://localhost:7332"}}
	a.queueDeepLinkRoute("")
	called := false
	a.dispatchRoute(func(origin, target string, navigate bool) {
		called = true
		if origin != "http://localhost:7332" || target != origin+"/" || navigate {
			t.Fatal("activation should focus without navigation")
		}
	}, nil)
	if !called {
		t.Fatal("activation ignored")
	}
	for _, origin := range []string{"https://example.org", "http://localhost:7332@other.test", "http://localhost:7332/other", "http://127.0.0.1:7332"} {
		if _, err := mainWindowURL(origin, "/"); err == nil {
			t.Fatal("unexpected main window origin", origin)
		}
	}
}

func TestRSSDeepLinkUsesRadarWithoutMainWindow(t *testing.T) {
	const query = "?add_feed=https%3A%2F%2Fexample.com%2Frss%3Fkey%3Da%252Fb%26limit%3D20%23latest"
	for _, scheme := range []string{"newsnext", "newsnext-dev"} {
		a := settingsTest(t)
		a.deepLinkScheme = scheme
		link := scheme + "://rss" + query
		a.prepareDeepLinks([]string{link})
		if !a.requested || a.pendingRoute != "/rss"+query {
			t.Fatal("cold start lost subscription")
		}
		if err := a.openDeepLink(link); err != nil {
			t.Fatal(err)
		}
		a.backendState = "ready"
		a.connections = &nativeConnectionsSession{webLoaded: true, web: webAccessSettings{Enabled: true, LocalAddress: "http://localhost:7332"}}
		count := 0
		show := func(string, string, bool) { t.Fatal("RSS opened Board") }
		panel := func(local, event, feed string) {
			count++
			if local != "http://localhost:7332" || event != "newsnext-rss" || feed != "https://example.com/rss?key=a%2Fb&limit=20" {
				t.Fatal(local, event, feed)
			}
		}
		a.dispatchRoute(show, panel)
		a.dispatchRoute(show, panel)
		if count != 1 || a.requested || a.pendingRoute != "" {
			t.Fatal("RSS dispatch must occur exactly once")
		}
		route, err := deepLinkRoute(scheme+"://rss/"+query, scheme)
		if err != nil {
			t.Fatal(err)
		}
		a.queueDeepLinkRoute(route)
		a.dispatchRoute(show, panel)
		if count != 2 {
			t.Fatal("warm launch lost subscription")
		}
	}
}
