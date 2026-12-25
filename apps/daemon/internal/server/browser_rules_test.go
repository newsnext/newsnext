package server

import (
	"context"
	"errors"
	"io"
	"net/http"
	"sync/atomic"
	"testing"
	"time"
)

func testBrowserRulePlan(priority int) browserRulePlan {
	rules := []any{Object{"priority": priority, "action": Object{"type": "block"}, "condition": Object{"requestDomains": []string{"blocked.test"}}}}
	return browserRulePlan{rules: rules, revision: fingerprint("browser-rules", rules)}
}

func TestBrowserRuleRevisionRemainsStableThroughHeaders(t *testing.T) {
	app := browserTestApp(t)
	var updates atomic.Int32
	started, headers := make(chan struct{}), make(chan struct{})
	connectTestBrowser(t, app, "one", func(ctx context.Context, name string, input Object) (any, error) {
		if name == "browser.rules" {
			updates.Add(1)
			return nil, nil
		}
		if text(input["url"]) == "https://first.test/a" {
			close(started)
			select {
			case <-headers:
			case <-ctx.Done():
				return nil, ctx.Err()
			}
		}
		return testHTTPResponse(text(input["url"]), 200, []byte("ok")), nil
	})
	done := make(chan error, 2)
	fetch := func(address string, rules browserRulePlan) {
		ctx := context.Background()
		request, _ := http.NewRequestWithContext(ctx, "GET", address, nil)
		response, err := app.browsers.fetch(request, nil, app.networkQueue, browserFetchOptions{plan: &rules})
		if err == nil {
			_, err = io.ReadAll(response.Body)
			response.Body.Close()
		}
		done <- err
	}
	go fetch("https://first.test/a", testBrowserRulePlan(1))
	select {
	case <-started:
	case <-time.After(3 * time.Second):
		t.Fatal("First request did not start")
	}
	go fetch("https://second.test/b", testBrowserRulePlan(2))
	state := &app.browsers.Capture("").client.rules
	deadline := time.Now().Add(time.Second)
	for {
		state.mu.Lock()
		waiting := state.updating
		state.mu.Unlock()
		if waiting {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("New revision did not wait for headers")
		}
		time.Sleep(time.Millisecond)
	}
	if updates.Load() != 1 {
		t.Fatal("Rules changed during an active request")
	}
	close(headers)
	for range 2 {
		if err := <-done; err != nil {
			t.Fatal(err)
		}
	}
	if updates.Load() != 2 {
		t.Fatal("New rule revision was not synchronized")
	}
	go fetch("https://third.test/c", testBrowserRulePlan(2))
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	if updates.Load() != 2 {
		t.Fatal("Unchanged rules were sent again")
	}
	go fetch("https://fourth.test/d", browserRulePlan{rules: []any{}, revision: fingerprint("browser-rules", []any{})})
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	if updates.Load() != 3 {
		t.Fatal("Removed rules were not cleared")
	}
}

func TestBrowserRuleFailureRequiresResynchronization(t *testing.T) {
	app := browserTestApp(t)
	var updates atomic.Int32
	connectTestBrowser(t, app, "one", func(_ context.Context, name string, input Object) (any, error) {
		if name == "browser.rules" {
			updates.Add(1)
			rules := array(input["rules"])
			if len(rules) > 0 && number(object(rules[0])["priority"]) == 2 {
				return nil, errors.New("Rule update reply failed")
			}
			return nil, nil
		}
		return testHTTPResponse(text(input["url"]), 200, []byte("ok")), nil
	})
	fetch := func(plan browserRulePlan) error {
		request, _ := http.NewRequestWithContext(t.Context(), "GET", "https://image.test/avatar.png", nil)
		response, err := app.browsers.fetch(request, nil, app.imageQueue, browserFetchOptions{plan: &plan})
		if err == nil {
			_, err = io.ReadAll(response.Body)
			response.Body.Close()
		}
		return err
	}
	if err := fetch(testBrowserRulePlan(1)); err != nil {
		t.Fatal(err)
	}
	if err := fetch(testBrowserRulePlan(2)); err == nil {
		t.Fatal("Failed update succeeded")
	}
	if err := fetch(testBrowserRulePlan(1)); err != nil {
		t.Fatal(err)
	}
	if updates.Load() != 3 {
		t.Fatal("Previous revision was reused after an uncertain update")
	}
	if err := fetch(testBrowserRulePlan(2)); err == nil {
		t.Fatal("Failed update succeeded")
	}
	if err := fetch(browserRulePlan{rules: []any{}, revision: fingerprint("browser-rules", []any{})}); err != nil {
		t.Fatal(err)
	}
	if updates.Load() != 5 {
		t.Fatal("Empty rules were not synchronized after an uncertain update")
	}
}
