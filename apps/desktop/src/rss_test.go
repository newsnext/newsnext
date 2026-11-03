package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestRssDeepLinksQueueRadarWithoutRequestingMainWindow(t *testing.T) {
	for _, href := range []string{
		"/?feed=https%3A%2F%2Fexample.com%2Frss",
		"/?/?add_feed=https%3A%2F%2Fexample.com%2Frss",
		"/?/i/?c=feed&a=add&url_rss=https%3A%2F%2Fexample.com%2Frss",
		"/?/public.php?op=bookmarklets--subscribe&feed_url=https%3A%2F%2Fexample.com%2Frss",
		"/?feed=https://example.com/rss;format=full",
	} {
		a := &desktopApp{requested: true, deepLinkScheme: "newsnext-dev"}
		a.prepareDeepLinks([]string{"newsnext-dev://" + href})
		if a.pendingRadarRoute != href || a.requested || a.navigation.Href != "" {
			t.Fatalf("RSS startup requested the main window: %+v", a.navigation)
		}
		if err := a.openDeepLink("newsnext-dev://" + href); err != nil || a.pendingRadarRoute != href {
			t.Fatal("startup replay lost its Radar intent", err)
		}
		if err := a.openDeepLink("newsnext-dev://" + href); err != nil || a.requested {
			t.Fatal("repeated RSS activation requested the main window", err)
		}
		a.queueDeepLinkRoute("/board/main?layer=next")
		if a.pendingRadarRoute != "" || !a.requested || a.navigation.Href != "/board/main?layer=next" {
			t.Fatal("ordinary navigation did not replace the pending subscription")
		}
	}
	for _, href := range []string{"/", "/?settings=connections", "https://example.com/?feed=bad", "//example.com/?feed=bad"} {
		if rssSubscriptionRoute(href) {
			t.Errorf("ordinary or foreign route detected as an RSS subscription: %s", href)
		}
	}
}

func TestRssRadarUsesAuthenticatedWindowEndpointWithoutFollowingRedirects(t *testing.T) {
	href := "/?/?add_feed=https%3A%2F%2Fexample.com%2Frss"
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var input struct{ Href string }
		if r.Method != http.MethodPost || r.URL.Path != "/api/radar" || r.Header.Get("Authorization") != "Bearer main-session" || r.Header.Get("Origin") != "mygo://localhost" || r.Header.Get("X-NewsNext-Client") != "web" {
			t.Error("missing native window authentication")
		}
		if err := json.NewDecoder(r.Body).Decode(&input); err != nil || input.Href != href {
			t.Error("subscription route changed", err)
		}
		w.Write([]byte(`{"result":null}`))
	}))
	defer server.Close()
	if err := requestRssRadar(context.Background(), server.URL, "main-session", href); err != nil {
		t.Fatal(err)
	}
	redirect := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, server.URL, http.StatusTemporaryRedirect)
	}))
	defer redirect.Close()
	if err := requestRssRadar(context.Background(), redirect.URL, "main-session", href); err == nil {
		t.Fatal("native session followed a redirect")
	}
}
