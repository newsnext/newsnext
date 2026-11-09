package main

import "testing"

func TestDeepLinkDestinationsAndEnvironmentIsolation(t *testing.T) {
	for _, scheme := range []string{"newsnext", "newsnext-dev"} {
		for _, route := range []string{"/", "/?layer=next", "/settings/connections", "/board/main?layer=now", "/board/main?layer=next", "/board/name%20with%20spaces?layer=next#card", "/future/page?value=one%26two", "/rss?add_feed=https%3A%2F%2Fexample.com%2Frss%3Fkey%3Done%26limit%3D20", "/?/?add_feed=https%3A%2F%2Frsshub.app%2Fdedao%2Fknowledge"} {
			value := scheme + "://" + route
			if href, err := deepLinkRoute(value, scheme); err != nil || href != route {
				t.Errorf("%s: got %q, %v", value, href, err)
			}
		}
	}
	for _, value := range []string{"https://settings/connections", "newsnext-dev:///", "newsnext://board/main", "newsnext://user@open", "newsnext://open:123", "newsnext:open", "newsnext:///%zz", "newsnext:////example.com", "newsnext:///%2Fexample.com", "newsnext:///%5Cexample.com", "newsnext://rss:123?add_feed=https://example.com/rss", "newsnext://rss.evil?add_feed=https://example.com/rss", "newsnext://user@rss?add_feed=https://example.com/rss", "newsnext://rss/path?add_feed=https://example.com/rss"} {
		if _, err := deepLinkRoute(value, "newsnext"); err == nil {
			t.Errorf("invalid deep link accepted: %s", value)
		}
	}
}

func TestRssDeepLinkEntryPreservesTheEncodedFeedURL(t *testing.T) {
	query := "?add_feed=https%3A%2F%2Fexample.com%2Frss%3Fkey%3Da%252Fb%26limit%3D20%23latest"
	for _, scheme := range []string{"newsnext", "newsnext-dev"} {
		for _, path := range []string{"", "/"} {
			if route, err := deepLinkRoute(scheme+"://rss"+path+query, scheme); err != nil || route != "/rss"+query {
				t.Fatalf("RSS entry changed its subscription: %q, %v", route, err)
			}
		}
	}
}

func TestDeepLinkKeepsLatestRouteUntilAcknowledged(t *testing.T) {
	a := settingsTest(t)
	a.deepLinkScheme = "newsnext-dev"
	if err := a.openDeepLink("newsnext-dev:///board/main?layer=now"); err != nil {
		t.Fatal(err)
	}
	a.loadPreferences()
	d := &Desktop{a}
	first := d.GetNavigation()
	if !a.requested || first.Href != "/board/main?layer=now" || first.Revision != 1 || a.window != nil {
		t.Fatal("cold launch lost the pending route")
	}
	if err := a.openDeepLink("newsnext:///settings/data"); err == nil || d.GetNavigation() != first {
		t.Fatal("a different environment changed the pending destination")
	}
	if err := a.openDeepLink("newsnext-dev:///board/main?layer=next"); err != nil {
		t.Fatal(err)
	}
	second := d.GetNavigation()
	d.AcknowledgeNavigation(first.Revision)
	if d.GetNavigation() != second || second.Href != "/board/main?layer=next" {
		t.Fatal("stale acknowledgement cleared a newer route")
	}
	d.AcknowledgeNavigation(second.Revision)
	if d.GetNavigation().Href != "" {
		t.Fatal("completed navigation was not acknowledged")
	}
	a.quitting = true
	if err := a.openDeepLink("newsnext-dev:///settings/data"); err != nil || d.GetNavigation().Href != "" {
		t.Fatal("deep link changed a closing App")
	}
}

func TestStartupDeepLinksAreSeededOnceAndLaterActivationsRemainAvailable(t *testing.T) {
	a := settingsTest(t)
	a.deepLinkScheme = "newsnext-dev"
	first := "newsnext-dev:///settings/connections"
	last := "newsnext-dev:///board/main?layer=next"
	a.prepareDeepLinks([]string{"--flag", "newsnext:///board/other", first, first, last})
	d := &Desktop{a}
	seed := d.GetNavigation()
	if !a.requested || seed.Revision != 1 || seed.Href != "/board/main?layer=next" {
		t.Fatal("startup did not seed only the latest valid route")
	}
	for _, value := range []string{first, first, last} {
		if err := a.openDeepLink(value); err != nil || d.GetNavigation() != seed {
			t.Fatal("MyGo replayed a seeded startup route", err)
		}
	}
	if len(a.startupDeepLinks) != 0 {
		t.Fatal("startup replay markers were retained")
	}
	d.AcknowledgeNavigation(seed.Revision)
	if err := a.openDeepLink(last); err != nil || d.GetNavigation().Revision != 2 || d.GetNavigation().Href != seed.Href {
		t.Fatal("a later activation of the same link was discarded", err)
	}
}

func TestSettingsOnlyDeepLinkOpensNativeDestinationWithoutMainPage(t *testing.T) {
	for _, scheme := range []string{"newsnext", "newsnext-dev"} {
		a := settingsTest(t)
		a.deepLinkScheme = scheme
		a.requested = true
		a.prepareDeepLinks([]string{scheme + ":///settings/connections"})
		if a.requested || !a.settingsRequested || a.settingsTab != "connections" || a.navigation.Href != "" {
			t.Fatal("cold settings link was routed through the main page")
		}
		// The OS replay is consumed; a later settings activation stays native.
		if err := a.openDeepLink(scheme + ":///settings/connections"); err != nil {
			t.Fatal(err)
		}
		if err := a.openDeepLink(scheme + ":///settings/appearance"); err != nil {
			t.Fatal(err)
		}
		if a.requested || !a.settingsRequested || a.settingsTab != "appearance" || a.window != nil {
			t.Fatal("settings activation opened the main page")
		}
		if err := a.openDeepLink(scheme + ":///settings/about"); err != nil || a.settingsTab != "about" || a.requested || a.window != nil {
			t.Fatal("About did not open its native destination", err)
		}
		if err := a.openDeepLink(scheme + ":///settings/shortcuts"); err != nil || a.settingsTab != "shortcuts" || a.requested || a.window != nil {
			t.Fatal("Shortcuts did not open its native destination", err)
		}
		a.queueDeepLinkRoute("/board/main?layer=next")
		if !a.requested || a.settingsRequested || a.navigation.Href != "/board/main?layer=next" {
			t.Fatal("Board navigation retained a pending settings request")
		}
	}
	for _, href := range []string{"/settings/unknown", "/settings/general?layer=next", "/settings/general#card", "/board/main?layer=next", "/?settings=general", "https://example.com/settings/general"} {
		if _, ok := settingsRoute(href); ok {
			t.Fatalf("unrelated route intercepted: %s", href)
		}
	}
}
