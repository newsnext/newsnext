package server

import (
	"os"
	"path/filepath"
	"testing"
)

func TestCommandDiagnostics(t *testing.T) {
	app := browserTestApp(t)
	ctx := t.Context()
	command := loaderTestCommand(t)
	program, err := loaderCommandPath(command, os.Getenv("PATH"))
	if err != nil {
		t.Fatal(err)
	}
	rules := []any{Object{"command": command, "args": []any{"private-arg"}}, Object{"command": command, "args": []any{}}}
	for path, manifest := range map[string]Object{
		filepath.Join(app.Config.Widgets, "sample", "source.json"): {
			"title": "Local", "color": "blue", "feeds": []any{Object{"id": "local", "network": []any{}, "exec": []any{Object{"command": "absent-newsnext-tool"}}, "loader": Object{"type": "rss", "exec": []any{"absent-newsnext-tool"}}}},
		},
		filepath.Join(app.Config.Widgets, "sample", "widget.json"): {
			"title": "Sample", "exec": rules, "loader": Object{"type": "history", "queries": Object{"items": Object{"type": "latest"}}},
		},
		filepath.Join(app.Config.Sources, "sample.json"): {
			"title": "Sample", "color": "blue", "snippets": Object{"local": Object{"exec": rules}},
			"feeds": []any{Object{"id": "news", "network": []any{}, "use": []any{"local"}, "loader": Object{"type": "rss", "exec": []any{command}}}},
		},
	} {
		if err := writePrivate(path, manifest); err != nil {
			t.Fatal(err)
		}
	}
	if err := app.catalog.Refresh(ctx); err != nil {
		t.Fatal(err)
	}
	got, err := app.Call(ctx, "doctor.commands", Object{})
	want := []Object{
		{"command": "absent-newsnext-tool", "available": false, "code": "EXEC_NOT_FOUND", "usedBy": []string{"feed:widget.sample:local"}},
		{"command": command, "available": true, "path": program, "usedBy": []string{"feed:sample:news", "widget:sample"}},
	}
	if err != nil || canonical(got) != canonical(want) {
		t.Fatalf("Got %v, %v, expected %v", got, err, want)
	}
	if _, err := app.Call(ctx, "doctor.commands", Object{"command": "arbitrary"}); err == nil {
		t.Fatal("Accepted arbitrary lookup")
	}
	if _, err := app.webCall(ctx, "doctor.commands", Object{}, "", ""); err == nil || errorValue(err).Code != "FORBIDDEN" {
		t.Fatal("Web client could inspect command paths", err)
	}
}
