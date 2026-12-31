package server

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"strings"
	"testing"

	"newsnext/server/internal/script"
)

func TestEvalSDKPermissions(t *testing.T) {
	app := browserTestApp(t)
	host := app.evalHost()
	if host.SaveSecrets != nil || host.Exec != nil || host.Fetch != nil {
		t.Fatal("Eval must not expose raw daemon calls or HTTP requests")
	}
	for _, method := range []string{"actions.runDirectory", "javascript.eval", "app.state", "doctor.commands", "catalog.reload", "widgets.create", "unknown", "application.replace", "daemon.setLogLevel", "daemon.getLogs", "actions.execute", "app.action"} {
		err := host.SDK(t.Context(), Object{"method": method, "version": 1}, func(any) error {
			t.Fatal("Denied SDK method yielded data")
			return nil
		})
		var failure *script.Error
		if !errors.As(err, &failure) || failure.Code != "FORBIDDEN" {
			t.Errorf("Expected SDK denial for %s, got %v", method, err)
		}
	}
	// Inherited rules must be checked after expanding the selected Feed.
	for name, options := range map[string]Object{
		"direct":  {"network": testNetwork("https://example.test", networkDirect)},
		"command": {"exec": []any{Object{"command": "example"}}},
		"secrets": {"secrets": []any{Object{"type": "cookie", "key": "token", "origin": "https://example.test", "itemKey": "token"}}},
	} {
		t.Run(name, func(t *testing.T) {
			if options["network"] == nil {
				options["network"] = testNetwork("https://example.test", networkExtensionFetch)
			}
			source := Object{
				"title": "Example", "color": "blue", "snippets": Object{"common": options},
				"feeds": []any{Object{"id": "feed", "use": []any{"common"}, "loader": Object{"type": "json", "url": "https://example.test/feed", "fields": Object{"title": "title", "url": "url"}}}},
			}
			denied := func(code string) {
				t.Helper()
				_, err := app.Call(t.Context(), "javascript.eval", Object{"script": code})
				if err == nil || errorValue(err).Code != "FORBIDDEN" {
					t.Fatalf("Expected restricted preview for %s, got %v", code, err)
				}
			}
			dir := t.TempDir()
			if err := writePrivate(filepath.Join(dir, "source.json"), source); err != nil {
				t.Fatal(err)
			}
			denied(fmt.Sprintf(`return await client.feed.debug({feedId: %s})`, raw(dir+":feed")))
			debug := fmt.Sprintf(`return await client.widget.debug({widgetId: %s})`, raw(dir))
			widget := Object{"title": "Test", "loader": Object{"type": "custom", "load": "./data.js#load"}}
			writeLoader := func(body string) {
				t.Helper()
				if err := writePrivate(filepath.Join(dir, "widget.json"), widget); err != nil {
					t.Fatal(err)
				}
				if err := writePrivateBytes(filepath.Join(dir, "data.js"), []byte(body)); err != nil {
					t.Fatal(err)
				}
			}
			writeLoader(`export function load(_, {client}) { return client.feed.load({feedId:"feed"}) }`)
			denied(debug)
			for key, value := range options {
				widget[key] = value
			}
			writeLoader(`export function load() { return 1 }`)
			denied(debug)
		})
	}
}

func sdkCacheServer(t testing.TB) *Server {
	t.Helper()
	if err := initializeContracts(); err != nil {
		t.Fatal(err)
	}
	database, err := openDatabase(filepath.Join(t.TempDir(), "sdk.db"), false, true)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := database.Close(); err != nil {
			t.Error(err)
		}
	})
	ready := make(chan struct{})
	close(ready)
	return &Server{ctx: context.Background(), ready: ready, database: database}
}

func TestSDKRequestOwnership(t *testing.T) {
	app := sdkCacheServer(t)
	value := Object{"nested": []any{"original"}}
	request := Object{"version": 1, "method": "cache.putMany", "timeoutMs": 1000, "namespace": "test", "entries": []any{Object{"key": "entry", "value": value}}}
	before := string(raw(request))
	responses := 0
	if err := app.SDK(context.Background(), request, func(result any) error {
		responses++
		if number(object(result)["stored"]) != 1 {
			t.Fatalf("Invalid SDK result: %v", result)
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if responses != 1 || string(raw(request)) != before {
		t.Fatal("SDK dispatch modified its caller's request")
	}
	value["nested"].([]any)[0] = "changed"
	entries, err := app.database.GetCache(context.Background(), "test", []string{"entry"}, false)
	if err != nil || string(entries["entry"].Value) != `{"nested":["original"]}` {
		t.Fatalf("Cached data retained caller-owned input: %v, %v", entries, err)
	}
}

func TestSDKMutationOwnsNestedInput(t *testing.T) {
	app := sdkCacheServer(t)
	workspace, err := openWorkspace(t.TempDir(), false, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { workspace.Close() })
	app.workspace = workspace
	app.catalog = &catalog{feeds: map[string]Object{}}
	boardID := workspace.Read().Data.BoardOrder[0]
	created, err := app.dispatch(context.Background(), "liveWidget.create", Object{"boardId": boardID, "widgetId": "example", "width": 2, "height": 1})
	if err != nil {
		t.Fatal(err)
	}
	widgetID := text(object(created)["id"])
	patch := Object{"metadata": Object{"title": "  Original  "}, "params": Object{"choices": []any{"original"}}}
	request := Object{"version": 1, "method": "liveWidget.configure", "liveWidgetId": widgetID, "params": patch["params"], "metadata": patch["metadata"]}
	before := string(raw(request))
	if err := app.SDK(context.Background(), request, func(any) error { return nil }); err != nil {
		t.Fatal(err)
	}
	if string(raw(request)) != before {
		t.Fatal("Mutation normalized caller-owned nested input")
	}
	object(patch["metadata"])["title"] = "changed"
	object(patch["params"])["choices"].([]any)[0] = "changed"
	widget := workspace.Read().Data.LiveWidgets[widgetID]
	if text(object(widget.Patch["metadata"])["title"]) != "Original" || array(object(widget.Patch["params"])["choices"])[0] != "original" {
		t.Fatal("Workspace retained caller-owned mutation input")
	}
}

func BenchmarkSDKCacheWrite(b *testing.B) {
	for _, size := range []int{1024, 64 * 1024} {
		b.Run(fmt.Sprintf("%dKiB", size/1024), func(b *testing.B) {
			app := sdkCacheServer(b)
			request := Object{"version": 1, "method": "cache.putMany", "namespace": "benchmark", "entries": []any{Object{"key": "entry", "value": strings.Repeat("x", size)}}}
			yield := func(any) error { return nil }
			b.ReportAllocs()
			b.ResetTimer()
			for b.Loop() {
				if err := app.SDK(context.Background(), request, yield); err != nil {
					b.Fatal(err)
				}
			}
		})
	}
}
