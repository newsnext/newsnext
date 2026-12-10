package app

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/MoeForge/moego/json"
)

func rssSubscriptionRoute(href string) bool {
	u, err := url.Parse(href)
	if err != nil || !appRoute(href) {
		return false
	}
	if u.Path == "/rss" || u.Path == "/rss/" {
		return true
	}
	if u.Path != "/" {
		return false
	}
	query := strings.TrimPrefix(u.RawQuery, "/?")
	// Only classify keys here; the daemon owns feed URL validation.
	for field := range strings.SplitSeq(query, "&") {
		rawKey, _, _ := strings.Cut(field, "=")
		key, err := url.QueryUnescape(rawKey)
		if err != nil {
			continue
		}
		if key == "add_feed" {
			return true
		}
	}
	return false
}

func (a *desktopApp) queueDeepLinkRoute(href string) {
	if tab, ok := settingsRoute(href); ok {
		a.selectSettingsTab(tab)
		a.settingsRequested = true
		a.requested = false
		a.pendingRssRoute = ""
		a.navigation.Href = ""
		return
	}
	a.settingsRequested = false
	a.requested = true
	if rssSubscriptionRoute(href) {
		a.pendingRssRoute = href
	} else {
		a.pendingRssRoute = ""
		a.requestNavigation(href)
	}
}

func (a *desktopApp) openRequestedRoute() {
	if a.settingsRequested {
		a.showSettings()
		return
	}
	if a.pendingRssRoute == "" {
		if a.requested {
			a.showWindow()
			a.emitNavigationRequest()
		}
		return
	}
	if a.backendState == "failed" {
		a.startBackend()
		return
	}
	if a.rssOpening || a.backendState != "ready" || a.quitting {
		return
	}
	href, backend, connection := a.pendingRssRoute, a.backend, a.connection
	a.rssOpening = true
	go func() {
		ctx, cancel := context.WithTimeout(a.ctx, 15*time.Second)
		defer cancel()
		err := requestRssRadar(ctx, connection.Backend, connection.Token, href)
		appMain(func() {
			a.rssOpening = false
			if a.quitting {
				return
			}
			if a.backend == backend && a.pendingRssRoute == href {
				if err != nil {
					a.report(err)
				}
				a.pendingRssRoute = ""
			} else if a.pendingRssRoute != "" {
				a.openRequestedRoute()
			}
		})
	}()
}

func requestRssRadar(ctx context.Context, backend, token, href string) error {
	body, _ := json.Marshal(map[string]string{"href": href})
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, backend+"/api/radar", bytes.NewReader(body))
	if err != nil {
		return err
	}
	request.Header.Set("Authorization", "Bearer "+token)
	request.Header.Set("Origin", "mygo://localhost")
	request.Header.Set("X-NewsNext-Client", "web")
	request.Header.Set("Content-Type", "application/json")
	client := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	response, err := client.Do(request)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		var result struct {
			Error struct{ Message string } `json:"error"`
		}
		_ = json.NewDecoder(io.LimitReader(response.Body, 65536)).Decode(&result)
		if result.Error.Message != "" {
			return errors.New(result.Error.Message)
		}
		return fmt.Errorf("could not open Radar: HTTP %d", response.StatusCode)
	}
	return nil
}
