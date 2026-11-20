package app

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/MoeForge/moego/json"
)

func TestRssDeepLinksQueueRadarWithoutNavigatingSubscriptionQuery(t *testing.T) {
	for _, href := range []string{
		"/rss?add_feed=https%3A%2F%2Fexample.com%2Frss",
		"/rss/?add_feed=https%3A%2F%2Fexample.com%2Frss",
		"/rss",
		"/?add_feed=https%3A%2F%2Fexample.com%2Frss",
		"/?/?add_feed=https%3A%2F%2Fexample.com%2Frss",
		"/?add_feed=https://example.com/rss;format=full",
	} {
		a := &desktopApp{requested: true, deepLinkScheme: "newsnext-dev"}
		a.prepareDeepLinks([]string{"newsnext-dev://" + href})
		if a.pendingRssRoute != href || !a.requested || a.navigation.Href != "" {
			t.Fatalf("RSS startup did not retain its subscription request: %+v", a.navigation)
		}
		if err := a.openDeepLink("newsnext-dev://" + href); err != nil || a.pendingRssRoute != href {
			t.Fatal("startup replay lost its Radar intent", err)
		}
		if err := a.openDeepLink("newsnext-dev://" + href); err != nil || !a.requested {
			t.Fatal("repeated RSS activation lost its main-window request", err)
		}
		a.queueDeepLinkRoute("/board/main?layer=next")
		if a.pendingRssRoute != "" || !a.requested || a.navigation.Href != "/board/main?layer=next" {
			t.Fatal("ordinary navigation did not replace the pending subscription")
		}
	}
	for _, href := range []string{"/", "/?settings=connections", "/?url=https://example.com/rss", "/?feed=https://example.com/rss", "/?url_rss=https://example.com/rss", "/?feed_url=https://example.com/rss", "/board/main?add_feed=https://example.com/rss", "https://example.com/?add_feed=bad", "//example.com/?add_feed=bad"} {
		if rssSubscriptionRoute(href) {
			t.Errorf("ordinary or foreign route detected as an RSS subscription: %s", href)
		}
	}
}

func TestRssEntryQueuesItsSubscriptionOnColdLaunch(t *testing.T) {
	link := "newsnext-dev://rss?add_feed=https%3A%2F%2Fexample.com%2Frss"
	a := &desktopApp{deepLinkScheme: "newsnext-dev"}
	a.prepareDeepLinks([]string{link})
	if a.pendingRssRoute != "/rss?add_feed=https%3A%2F%2Fexample.com%2Frss" || a.navigation.Href != "" || !a.requested {
		t.Fatal("RSS entry did not queue a subscription independently of page navigation")
	}
	for range 2 {
		if err := a.openDeepLink(link); err != nil || a.pendingRssRoute == "" || a.navigation.Href != "" {
			t.Fatal("RSS entry lost its subscription during startup replay or activation", err)
		}
	}
}

func TestRssRadarUsesAuthenticatedDesktopEndpointWithoutFollowingRedirects(t *testing.T) {
	href := "/?/?add_feed=https%3A%2F%2Fexample.com%2Frss"
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var input struct{ Href string }
		if r.Method != http.MethodPost || r.URL.Path != "/api/radar" || r.Header.Get("Authorization") != "Bearer main-session" || r.Header.Get("Origin") != "mygo://localhost" || r.Header.Get("X-NewsNext-Client") != "web" {
			t.Error("missing desktop authentication")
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
