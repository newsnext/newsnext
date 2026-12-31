package server

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"newsnext/server/internal/script"
)

func TestLoaderCommandHelper(t *testing.T) {
	if len(os.Args) < 4 || os.Args[2] != "--" {
		return
	}
	switch os.Args[3] {
	case "json":
		fmt.Print(`{"rows":[{"name":"Example","count":3}]}`)
	case "html":
		os.Stdout.Write([]byte("<article><a href='/one'>Caf\xe9</a></article>"))
	case "rss":
		fmt.Print(`<rss version="2.0"><channel><title>Feed</title><item><title>One</title><link>https://example.com/one</link></item></channel></rss>`)
	case "embedded":
		fmt.Print(`<script>[{"name":"One","link":"/one"}]</script>`)
	case "overflow":
		fmt.Print(strings.Repeat("a", 4<<20+1))
	case "spawn", "orphan":
		child := exec.Command(os.Args[0], os.Args[1], "--", "ready")
		child.Stdout, child.Stderr = os.Stdout, os.Stderr
		if err := child.Start(); err != nil {
			t.Fatal(err)
		}
		if os.Args[3] == "spawn" {
			child.Wait()
		}
	case "ready":
		fmt.Print("ready")
		time.Sleep(10 * time.Second)
	case "sleep":
		time.Sleep(10 * time.Second)
	default:
		fmt.Print(os.Args[3])
		fmt.Fprint(os.Stderr, "diagnostic")
		os.Exit(7)
	}
	os.Exit(0)
}

func loaderTestCommand(t *testing.T) string {
	t.Helper()
	path, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("SHELL", "")
	t.Setenv("PATH", filepath.Dir(path))
	return strings.TrimSuffix(filepath.Base(path), ".exe")
}

func TestLoaderCommandLookup(t *testing.T) {
	dir := t.TempDir()
	t.Chdir(dir)
	t.Setenv("PATH", ".")
	name := "newsnext-doctor-tool"
	file := name
	if runtime.GOOS == "windows" {
		file += ".exe"
	}
	if err := os.WriteFile(file, []byte("invalid executable"), 0700); err != nil {
		t.Fatal(err)
	}
	if _, err := loaderCommandPath(name, os.Getenv("PATH")); !errors.Is(err, exec.ErrNotFound) {
		t.Fatal("Resolved relative PATH entry", err)
	}
	t.Setenv("PATH", dir)
	if path, err := loaderCommandPath(name, os.Getenv("PATH")); err != nil || path != filepath.Join(dir, file) {
		t.Fatal(path, err)
	}
	c := loaderCommands{rules: []any{Object{"command": name}}}
	if _, err := c.execute(t.Context(), name, []any{}); err == nil || errorValue(err).Code != "EXEC_FAILED" {
		t.Fatal("Invalid program must fail without a shell fallback", err)
	}
	if err := os.Remove(file); err != nil {
		t.Fatal(err)
	}
	if _, err := c.execute(t.Context(), name, []any{}); err == nil || errorValue(err).Code != "EXEC_NOT_FOUND" {
		t.Fatal("Expected missing command", err)
	}
}

func TestLoaderCommandDescendants(t *testing.T) {
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	for _, mode := range []string{"spawn", "orphan"} {
		t.Run(mode, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
			defer cancel()
			cmd := loaderCommand{path: exe, dir: t.TempDir(), args: []string{"-test.run=^TestLoaderCommandHelper$", "--", mode}, env: []string{"SystemRoot=" + os.Getenv("SystemRoot")}}
			out, writer := io.Pipe()
			defer out.Close()
			done := make(chan error, 1)
			go func() {
				_, err := cmd.capture(ctx, writer, io.Discard)
				writer.Close()
				done <- err
			}()
			if mode == "spawn" {
				ready := make([]byte, len("ready"))
				if _, err := io.ReadFull(out, ready); err != nil || string(ready) != "ready" {
					t.Fatal("Descendant did not start", err)
				}
				cancel()
			}
			// A live descendant keeps the output pipe open past the drain timeout.
			io.Copy(io.Discard, out)
			if err := <-done; err != nil || errors.Is(ctx.Err(), context.DeadlineExceeded) {
				t.Fatal("Process group failed to release stdout", err, ctx.Err())
			}
		})
	}
}

func TestLoaderCommandPolicy(t *testing.T) {
	command := loaderTestCommand(t)
	literal := `中文 $(echo hi); * "quoted" & %PATH% \`
	args := []any{"-test.run=^TestLoaderCommandHelper$", "--", literal}
	c := loaderCommands{rules: []any{Object{"command": command, "args": args}, Object{"command": "none", "args": []any{}}}}
	for _, tc := range []struct {
		command string
		args    []any
		allowed bool
	}{
		{"none", nil, true}, {"none", []any{"x"}, false}, {command, nil, false}, {"other", nil, false},
	} {
		if matchesExecRule(c.rules, tc.command, tc.args, false) != tc.allowed {
			t.Fatalf("incorrect exec match for %q %v", tc.command, tc.args)
		}
	}
	run := func(ctx context.Context, value any) (Object, error) {
		return c.run(ctx, raw(Object{"command": command, "args": []any{args[0], args[1], value}}))
	}
	got, err := run(t.Context(), literal)
	if err != nil || got["stdout"] != literal || got["stderr"] != "diagnostic" || got["exitCode"] != 7 {
		t.Fatal(got, err)
	}
	for _, arg := range []string{"other", "{{ feed.params.mode }}"} {
		if _, err := run(t.Context(), arg); err == nil || errorValue(err).Code != "FORBIDDEN" {
			t.Fatal(err)
		}
	}
	c.rules = []any{Object{"command": command}}
	if _, err := run(t.Context(), nil); err == nil {
		t.Fatal("null argument accepted")
	}
	if _, err := run(t.Context(), "overflow"); err == nil || errorValue(err).Code != "EXEC_LIMIT" {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 100*time.Millisecond)
	defer cancel()
	if _, err := run(ctx, "sleep"); !errors.Is(err, context.DeadlineExceeded) || errorValue(err).Code != "TIMEOUT" {
		t.Fatal(err)
	}
	aborted, abort := context.WithCancel(t.Context())
	abort()
	if _, err := run(aborted, "sleep"); !errors.Is(err, context.Canceled) || errorValue(err).Code != "ABORTED" {
		t.Fatal(err)
	}
}

func TestLoaderExecSourceAndWidget(t *testing.T) {
	command := loaderTestCommand(t)
	cat := testCatalog(t)
	dir := filepath.Join(cat.config.Sources, "example")
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	rule := []any{Object{"command": command, "args": []any{"-test.run=^TestLoaderCommandHelper$", "--", "ran"}}}
	loader := Object{"type": "custom", "load": "./load.js#load"}
	manifest := Object{"title": "Example", "color": "blue", "snippets": Object{"_": Object{"network": []any{}, "loader": loader}, "local": Object{"exec": rule}}, "feeds": []any{Object{"id": "allowed", "use": []any{"local"}}, Object{"id": "denied"}}}
	if err := writePrivate(filepath.Join(dir, "source.json"), manifest); err != nil {
		t.Fatal(err)
	}
	module := []byte(fmt.Sprintf(`export async function load(_,ctx){
 const result=await ctx.exec(%q,["-test.run=^TestLoaderCommandHelper$","--","ran"])
 return {items:[{title:result.stdout,url:"https://example.com/"}]}
 }`, command))
	if err := writePrivateBytes(filepath.Join(dir, "load.js"), module); err != nil {
		t.Fatal(err)
	}
	if err := cat.Refresh(t.Context()); err != nil {
		t.Fatal(err)
	}
	service := &Server{Config: cat.config, engine: testSourceEngine(t, cat), catalog: cat, workspace: &Workspace{}, browsers: &browsers{}, httpClient: http.DefaultClient}
	got, err := service.debugFeed(t.Context(), Object{"feedId": "example:allowed"})
	if err != nil || !strings.Contains(string(raw(got)), `"ran"`) {
		t.Fatal(got, err)
	}
	if _, err := service.debugFeed(t.Context(), Object{"feedId": "example:denied"}); err == nil || errorValue(err).Code != "FORBIDDEN" {
		t.Fatal(err)
	}
	app, widgetDir := widgetTestServer(t, dataWidget(Object{}))
	app.engine = script.New(cat.config.Resources)
	t.Cleanup(app.engine.Close)
	if err := writePrivateBytes(filepath.Join(widgetDir, "load.js"), module); err != nil {
		t.Fatal(err)
	}
	widget := Object{"title": "Example", "color": "blue", "loader": loader, "exec": rule}
	result, err := app.widgets.loadWidget(t.Context(), widgetDir, widget, Object{}, Object{}, app.browsers.Capture(""), nil)
	if err != nil || !strings.Contains(string(result.Value), `"ran"`) {
		t.Fatal(string(result.Value), err)
	}
	delete(widget, "exec")
	if _, err := app.widgets.loadWidget(t.Context(), widgetDir, widget, Object{}, Object{}, app.browsers.Capture(""), nil); err == nil || errorValue(err).Code != "FORBIDDEN" {
		t.Fatal(err)
	}
}

func TestExplicitEmptyFeed(t *testing.T) {
	for _, flag := range []any{true, false, "yes"} {
		output, err := normalizeFeedOutput(t.Context(), Object{"allowEmpty": flag, "items": []any{}})
		if (err == nil) != (flag == true) || err == nil && canonical(output) != `{"items":[]}` {
			t.Fatal(flag, output, err)
		}
	}
}

func TestWidgetScriptCommand(t *testing.T) {
	command := loaderTestCommand(t)
	app, dir := widgetTestServer(t, dataWidget(Object{}))
	resources, err := filepath.Abs("../../dist")
	if err != nil {
		t.Fatal(err)
	}
	app.engine = script.New(resources)
	t.Cleanup(app.engine.Close)
	manifest := Object{
		"title":  "Command",
		"exec":   []any{Object{"command": command, "args": []any{"-test.run=^TestLoaderCommandHelper$", "--", "json"}}},
		"loader": Object{"type": "custom", "load": "./data.js#load"},
	}
	if err := writePrivateBytes(filepath.Join(dir, "data.js"), []byte(fmt.Sprintf(`export async function load(_,ctx) {
  const {stdout} = await ctx.exec(%q, ["-test.run=^TestLoaderCommandHelper$", "--", "json"])
  return {items:JSON.parse(stdout).rows.map(row => ({label:row.name,value:row.count}))}
}`, command))); err != nil {
		t.Fatal(err)
	}
	if err := writePrivate(filepath.Join(dir, "widget.json"), manifest); err != nil {
		t.Fatal(err)
	}
	got, err := app.widgets.execute(t.Context(), widgetDataRequest{widgetID: "example"})
	if err != nil {
		t.Fatal(err)
	}
	if canonical(object(got)["data"]) != canonical(Object{"items": []any{Object{"label": "Example", "value": 3}}}) {
		t.Fatal(got)
	}
}

func TestStructuredCommandLoaders(t *testing.T) {
	command := loaderTestCommand(t)
	cat := testCatalog(t)
	dir := filepath.Join(cat.config.Sources, "example")
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	feeds := []any{}
	for key, loader := range map[string]Object{
		"html":     {"type": "html", "decoding": "windows-1252", "items": "article", "fields": Object{"title": "a", "url": Object{"select": "a", "attr": "href"}}},
		"embedded": {"type": "json", "embeddedJson": Object{"select": "script"}, "fields": Object{"title": "name", "url": "link"}},
		"rss":      {"type": "rss"},
		"failed":   {"type": "rss"},
	} {
		loader["exec"] = []any{command, "-test.run=^TestLoaderCommandHelper$", "--", key}
		feeds = append(feeds, Object{"id": key, "network": []any{}, "loader": loader, "exec": []any{Object{"command": command, "args": []any{"-test.run=^TestLoaderCommandHelper$", "--", key}}}})
	}
	manifest := Object{"title": "Example", "color": "blue", "baseUrl": "https://example.com/", "feeds": feeds}
	if err := writePrivate(filepath.Join(dir, "source.json"), manifest); err != nil {
		t.Fatal(err)
	}
	if err := cat.Refresh(t.Context()); err != nil {
		t.Fatal(err)
	}
	service := &Server{Config: cat.config, catalog: cat, workspace: &Workspace{}, browsers: &browsers{}, httpClient: http.DefaultClient}
	for _, key := range []string{"html", "embedded", "rss", "failed"} {
		got, err := service.debugFeed(t.Context(), Object{"feedId": "example:" + key})
		if key == "failed" {
			if err == nil || errorValue(err).Code != "EXEC_FAILED" || !strings.Contains(err.Error(), "exited with code 7") {
				t.Fatal(err)
			}
			continue
		}
		want := "One"
		if key == "html" {
			want = "Café"
		}
		if err != nil || !strings.Contains(string(raw(got)), want) || !strings.Contains(string(raw(got)), "https://example.com/one") {
			t.Error(key, err, string(raw(got)))
		}
	}
}
