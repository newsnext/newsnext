package server

import (
	"context"
	"fmt"
	"path/filepath"
	"strings"
	"testing"
)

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
	created, err := app.Action(context.Background(), "liveWidget.create", Object{"boardId": boardID, "widgetId": "example", "dataScope": Object{"type": "board"}, "size": Object{"width": 2, "height": 1}})
	if err != nil {
		t.Fatal(err)
	}
	widgetID := text(object(created)["liveWidgetId"])
	patch := Object{"metadata": Object{"title": "  Original  "}, "params": Object{"choices": []any{"original"}}, "dataScope": Object{"type": "cards", "cardIds": []any{}}}
	request := Object{"version": 1, "method": "actions.execute", "name": "liveWidget.configure", "input": Object{"liveWidgetId": widgetID, "patch": patch}}
	before := string(raw(request))
	if err := app.SDK(context.Background(), request, func(any) error { return nil }); err != nil {
		t.Fatal(err)
	}
	if string(raw(request)) != before {
		t.Fatal("Mutation normalized caller-owned nested input")
	}
	object(patch["metadata"])["title"] = "changed"
	object(patch["params"])["choices"].([]any)[0] = "changed"
	object(patch["dataScope"])["type"] = "invalid"
	widget := workspace.Read().Data.LiveWidgets[widgetID]
	if text(object(widget.Patch["metadata"])["title"]) != "Original" || array(object(widget.Patch["params"])["choices"])[0] != "original" || widget.DataScope["type"] != "cards" {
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
