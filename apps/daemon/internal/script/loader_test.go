package script

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/MoeForge/moejs"
)

func TestEvalImports(t *testing.T) {
	resources, _ := filepath.Abs("../../dist")
	engine := New(resources)
	defer engine.Close()
	dir := t.TempDir()
	entry := filepath.Join(dir, "index.js")
	if err := os.WriteFile(entry, []byte("export default () => 42"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := engine.Run(t.Context(), "execute", Object{"kind": "eval", "script": "return 1"}, dir, Host{}); err == nil {
		t.Fatal("Unexpected legacy script entrypoint")
	}
	if _, err := engine.Run(t.Context(), "loadWidget", Object{"module": entry, "exportName": "default", "context": Object{}}, "", Host{}); err == nil {
		t.Fatal("Missing Widget directory fell back to the working directory")
	}
	// A module compiled by a Widget must stay unavailable to a later eval.
	if _, err := engine.Run(t.Context(), "loadWidget", Object{"module": entry, "exportName": "default", "context": Object{}}, dir, Host{}); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{
		"buffer", "node:fs", "node:fs/promises", "fs", "fs/promises", "node:child_process",
		entry, (&url.URL{Scheme: "file", Path: filepath.ToSlash(entry)}).String(),
		"./index.js", "./source-executor.js", "./eval-executor.js", "@newsnext/sdk/internal/host",
	} {
		code := fmt.Sprintf("await import(%q)", name)
		_, err := engine.Run(t.Context(), "evaluate", Object{"script": code}, dir, Host{})
		if err == nil || !strings.Contains(err.Error(), "unavailable in eval") {
			t.Errorf("Expected eval import denial for %q, got %v", name, err)
		}
	}
	code := `
const {Buffer} = await import("node:buffer")
const {groupCount} = await import("@newsnext/sdk/analytics")
const {normalizeWhitespace} = await import("@newsnext/sdk/source")
const label = normalizeWhitespace(Buffer.from(" hello ").toString())
return groupCount([label], value => value)[0].label`
	result, err := engine.Run(t.Context(), "evaluate", Object{"script": code}, dir, Host{})
	if err != nil || !strings.Contains(string(result.Value), `"result":"hello"`) {
		t.Fatalf("Eval helper imports: %s %v", result.Value, err)
	}
}

func TestAuthoredImportsExcludeNodeModules(t *testing.T) {
	resources, _ := filepath.Abs("../../dist")
	engine := New(resources)
	defer engine.Close()
	dir := t.TempDir()
	write := func(file, contents string) string {
		t.Helper()
		path := filepath.Join(dir, file)
		if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(contents), 0600); err != nil {
			t.Fatal(err)
		}
		return path
	}
	write("node_modules/fixture/package.json", `{"name":"fixture","exports":"./index.js"}`)
	installed := write("node_modules/fixture/index.js", `export default "installed"`)
	write("helper.ts", `export {default} from "fixture"`)
	write("tsconfig.json", `{"compilerOptions":{"paths":{"alias":["./node_modules/fixture/index.js"]}}}`)
	entry := write("entry.ts", `
export async function load({name}) { return (await import(name)).default }
export default {setup(ctx) { ctx.registerActions({read:load}) }}`)
	check := func(method string, input Object) {
		t.Helper()
		if _, err := engine.Run(t.Context(), method, input, dir, Host{}); err == nil || !strings.Contains(err.Error(), "node_modules") {
			t.Fatalf("%s accepted an installed dependency or returned the wrong error: %v", method, err)
		}
	}
	for _, name := range []string{"fixture", "./node_modules/fixture/index.js", (&url.URL{Scheme: "file", Path: filepath.ToSlash(installed)}).String()} {
		params := Object{"name": name}
		input := Object{"module": entry, "exportName": "load", "params": params}
		check("load", input)
		check("request", input)
		input["context"] = Object{"widgetId": "test"}
		check("loadWidget", input)
		input["context"] = Object{"widgetId": "test", "liveWidgetId": "instance", "input": params}
		check("loadWidget", input)
		check("plugin", Object{"module": entry, "name": "read", "input": params})
	}
	for _, src := range []string{
		`import "buffer"`, `import "fixture"`, `import "@scope/fixture"`, `import "alias"`,
		`import "./helper.ts"`, `import "./node_modules/fixture/index.js"`,
		`await import("fixture")`,
	} {
		check("plugin", Object{"module": write("static.js", src)})
	}
	commonJS := write("require.js", `const dep = require("fixture"); export default dep`)
	if _, err := engine.Run(t.Context(), "plugin", Object{"module": commonJS}, dir, Host{}); err == nil || !strings.Contains(err.Error(), "require") {
		t.Fatal("CommonJS require was available", err)
	}
	if err := os.Symlink(installed, filepath.Join(dir, "alias.js")); err == nil {
		check("plugin", Object{"module": write("static.js", `import "./alias.js"`)})
		check("plugin", Object{"module": entry, "name": "read", "input": Object{"name": "./alias.js"}})
	}
	write("lib/node_modules_info.js", `export default {label:"local"}`)
	write("lib/helper.ts", `import data from "./node_modules_info.js"; export const label:string = data.label`)
	local := write("local.js", `
import {Buffer} from "node:buffer"
import {normalizeWhitespace} from "@newsnext/sdk/source"
import {label} from "./lib/helper.ts"
export function load(){ return normalizeWhitespace(Buffer.from(label).toString()) }`)
	result, err := engine.Run(t.Context(), "loadWidget", Object{"module": local, "exportName": "load", "context": Object{}}, dir, Host{})
	if err != nil || string(result.Value) != `"local"` || len(result.Dependencies) != 3 {
		t.Fatal("unexpected local module result", string(result.Value), result.Dependencies, err)
	}
}

func TestAuthoredImportsRequireJSOrTS(t *testing.T) {
	resources, _ := filepath.Abs("../../dist")
	engine := New(resources)
	defer engine.Close()
	dir := t.TempDir()
	entry := filepath.Join(dir, "entry.js")
	input := Object{"module": entry, "exportName": "load", "context": Object{}}
	check := func(source string) {
		t.Helper()
		if err := os.WriteFile(entry, []byte(source), 0600); err != nil {
			t.Fatal(err)
		}
		_, err := engine.Run(t.Context(), "loadWidget", input, dir, Host{})
		if err == nil || !strings.Contains(err.Error(), "expected a .js or .ts module") {
			t.Fatalf("Expected a module extension error for %s, got %v", source, err)
		}
	}
	for _, name := range []string{"data.json", "data.mjs", "data.mts", "data"} {
		// The array is also valid JavaScript. Reject it before compilation.
		if err := os.WriteFile(filepath.Join(dir, name), []byte(`[1,2]`), 0600); err != nil {
			t.Fatal(err)
		}
		check(fmt.Sprintf(`import "./%s"; export function load(){return 1}`, name))
		check(fmt.Sprintf(`export async function load(){await import("./%s"); return 1}`, name))
	}
	if err := os.Symlink(filepath.Join(dir, "data.json"), filepath.Join(dir, "alias.js")); err == nil {
		check(`import "./alias.js"; export function load(){return 1}`)
	}
	if err := os.Symlink(entry, filepath.Join(dir, "alias.json")); err == nil {
		check(`import "./alias.json"; export function load(){return 1}`)
	}
}

func TestNativeModulesRecheckImportRootsAfterCacheHit(t *testing.T) {
	resources, _ := filepath.Abs("../../dist")
	engine := New(resources)
	defer engine.Close()
	root := t.TempDir()
	subdir := filepath.Join(root, "widget")
	if err := os.Mkdir(subdir, 0700); err != nil {
		t.Fatal(err)
	}
	entry := filepath.Join(subdir, "entry.js")
	if err := os.WriteFile(entry, []byte(`export {load} from "../shared.js"`), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "shared.js"), []byte(`export function load(){return 42}`), 0600); err != nil {
		t.Fatal(err)
	}
	input := Object{"module": entry, "exportName": "load", "context": Object{}}
	if out, err := engine.Run(t.Context(), "loadWidget", input, root, Host{}); err != nil || string(out.Value) != "42" {
		t.Fatal("Expected shared dependency within package", string(out.Value), err)
	}
	if _, err := engine.Run(t.Context(), "loadWidget", input, subdir, Host{}); err == nil || !strings.Contains(err.Error(), "package directory") {
		t.Fatal("Expected narrower package to reject cached dependency", err)
	}
}

func TestNativeModulesShareStateOnlyWithinOneExecution(t *testing.T) {
	resources, _ := filepath.Abs("../../dist")
	engine := New(resources)
	defer engine.Close()
	dir := t.TempDir()
	write := func(name, body string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(dir, name), []byte(body), 0600); err != nil {
			t.Fatal(err)
		}
	}
	write("entry.ts", `
import {next} from "./counter.ts"
import data from "./data.js"
export function read(): number {return data.count}
export async function load() {
  const {default:again} = await import("./data.js")
  return [next(),read(),data===again]
}`)
	write("counter.ts", `
import {read} from "./entry.ts"
import data from "./data.js"
export function next(): number {data.count = read()+1; return data.count}`)
	input := Object{"module": filepath.Join(dir, "entry.ts"), "exportName": "load", "context": Object{}}
	run := func() (Result, error) {
		return engine.Run(t.Context(), "loadWidget", input, dir, Host{})
	}
	write("data.js", `export default {count:1}`)
	for range 2 {
		out, err := run()
		if err != nil || len(out.Dependencies) != 3 || string(out.Value) != `[2,2,true]` {
			t.Fatal("wrong module identity or leaked state", string(out.Value), out.Dependencies, err)
		}
	}
	write("data.js", `export default {`)
	if _, err := run(); err == nil || !strings.Contains(err.Error(), "data.js") {
		t.Fatal("expected an invalid JavaScript module", err)
	}
	write("data.js", `export default {count:2}`)
	if out, err := run(); err != nil || string(out.Value) != `[3,3,true]` {
		t.Fatal("module edit did not recover", string(out.Value), err)
	}
}

func TestLoaderSessionPinsImportsAndInvalidatesChangedDependencies(t *testing.T) {
	directory := t.TempDir()
	loader := NewLoader(filepath.Join(directory, "resources"))
	entry := filepath.Join(directory, "entry.js")
	dependency := filepath.Join(directory, "dependency.js")
	const original = `export const value = 'before';`
	const changed = `export const value = 'after!';`
	for path, source := range map[string]string{
		entry:      `import {value} from './dependency.js'; export default value;`,
		dependency: original,
	} {
		if err := os.WriteFile(path, []byte(source), 0600); err != nil {
			t.Fatal(err)
		}
	}
	link := func(session *Loader) (*moejs.Module, error) {
		main, err := session.Module(entry)
		if err != nil {
			return nil, err
		}
		_, err = moejs.Link(main, session.Resolve)
		return main, err
	}
	session := loader.Session(t.Context())
	before, err := link(session)
	if err != nil {
		t.Fatal(err)
	}
	dependencies := session.Dependencies()
	if len(dependencies) != 2 || dependencies[dependency] != ContentDigest([]byte(original)) {
		t.Fatalf("Import dependencies missing: %v", dependencies)
	}
	info, err := os.Stat(dependency)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(dependency, []byte(changed), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(dependency, info.ModTime(), info.ModTime()); err != nil {
		t.Fatal(err)
	}
	if pinned, err := link(session); err != nil || pinned != before || session.Dependencies()[dependency] != dependencies[dependency] {
		t.Fatalf("An execution changed its imported module: %v", err)
	}
	next := loader.Session(t.Context())
	after, err := link(next)
	if err != nil || after != before || next.used[dependency].module == session.used[dependency].module || next.Dependencies()[dependency] != ContentDigest([]byte(changed)) {
		t.Fatalf("Expected only the changed dependency to recompile: %v", err)
	}
	if err := os.Remove(dependency); err != nil {
		t.Fatal(err)
	}
	if _, err := link(loader.Session(t.Context())); err == nil {
		t.Fatal("A missing dependency reused cached code")
	}
	if err := os.WriteFile(dependency, []byte(`export const value = 'restored';`), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := link(loader.Session(t.Context())); err != nil {
		t.Fatalf("A failed import prevented recovery: %v", err)
	}
}

func TestLoaderConcurrentSessionsShareCompiledCode(t *testing.T) {
	directory := t.TempDir()
	path := filepath.Join(directory, "module.js")
	if err := os.WriteFile(path, []byte(`export const payload = "`+strings.Repeat("x", 128<<10)+`";`), 0600); err != nil {
		t.Fatal(err)
	}
	loader := NewLoader(directory)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	start := make(chan struct{})
	type result struct {
		module *moejs.Module
		err    error
	}
	results := make(chan result, 16)
	for range cap(results) {
		go func() {
			<-start
			session := loader.Session(ctx)
			module, err := session.Module(path)
			results <- result{module, err}
		}()
	}
	close(start)
	var shared *moejs.Module
	for range cap(results) {
		select {
		case result := <-results:
			if result.err != nil {
				t.Fatal(result.err)
			}
			if shared != nil && result.module != shared {
				t.Fatal("Concurrent executions compiled the same module separately")
			}
			shared = result.module
		case <-ctx.Done():
			t.Fatal(ctx.Err())
		}
	}
}

func TestLoaderPendingImportDoesNotBlockOtherModulesOrCancellation(t *testing.T) {
	directory := t.TempDir()
	path := filepath.Join(directory, "pending.js")
	other := filepath.Join(directory, "other.js")
	if err := os.WriteFile(other, []byte(`export default 'ready';`), 0600); err != nil {
		t.Fatal(err)
	}
	loader := NewLoader(directory)
	owner, stopOwner := context.WithCancel(context.Background())
	defer stopOwner()
	pending := &moduleLoad{ctx: owner, done: make(chan struct{})}
	loader.loading[path] = pending
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Millisecond)
	defer cancel()
	finished := make(chan error, 1)
	go func() {
		_, err := loader.Session(ctx).Module(path)
		finished <- err
	}()
	otherContext, stopOther := context.WithTimeout(context.Background(), time.Second)
	defer stopOther()
	if _, err := loader.Session(otherContext).Module(other); err != nil {
		t.Fatalf("An unrelated module was blocked: %v", err)
	}
	select {
	case err := <-finished:
		if !errors.Is(err, context.DeadlineExceeded) {
			t.Fatalf("Waiting for an import ignored cancellation: %v", err)
		}
	case <-otherContext.Done():
		t.Fatal("Canceled import kept waiting")
	}
	if owner.Err() != nil {
		t.Fatal("Canceling a waiter canceled the module owner")
	}
}

func TestLoaderCanceledExecutionCannotImportCachedCode(t *testing.T) {
	directory := t.TempDir()
	path := filepath.Join(directory, "module.js")
	if err := os.WriteFile(path, []byte(`export default 'ready';`), 0600); err != nil {
		t.Fatal(err)
	}
	loader := NewLoader(directory)
	ctx, cancel := context.WithCancel(context.Background())
	session := loader.Session(ctx)
	if _, err := session.Module(path); err != nil {
		t.Fatal(err)
	}
	cancel()
	if _, err := session.Module(path); !errors.Is(err, context.Canceled) {
		t.Fatalf("A canceled execution imported cached code: %v", err)
	}
}

func TestLoaderCanceledCompilationDoesNotCancelAnotherExecution(t *testing.T) {
	for _, extension := range []string{"js", "ts"} {
		t.Run(extension, func(t *testing.T) {
			directory := t.TempDir()
			path := filepath.Join(directory, "module."+extension)
			var source strings.Builder
			for index := range 8000 {
				fmt.Fprintf(&source, "export const value%d = %d;\n", index, index)
			}
			if err := os.WriteFile(path, []byte(source.String()), 0600); err != nil {
				t.Fatal(err)
			}
			loader := NewLoader(filepath.Join(directory, "resources"))
			owner, stopOwner := context.WithCancel(context.Background())
			defer stopOwner()
			finished := make(chan error, 2)
			go func() {
				_, err := loader.Session(owner).Module(path)
				finished <- err
			}()
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			for {
				loader.mu.Lock()
				pending := loader.loading[path] != nil
				loader.mu.Unlock()
				if pending {
					break
				}
				select {
				case err := <-finished:
					t.Fatalf("Compilation finished before cancellation: %v", err)
				case <-ctx.Done():
					t.Fatal("Compilation did not start")
				case <-time.After(time.Millisecond):
				}
			}
			go func() {
				_, err := loader.Session(ctx).Module(path)
				finished <- err
			}()
			stopOwner()
			canceled, succeeded := 0, 0
			for range 2 {
				select {
				case err := <-finished:
					if errors.Is(err, context.Canceled) {
						canceled++
					} else if err == nil {
						succeeded++
					} else {
						t.Fatal(err)
					}
				case <-ctx.Done():
					t.Fatal("An import remained blocked after compilation was canceled")
				}
			}
			if canceled != 1 || succeeded != 1 {
				t.Fatalf("Compilation ownership: canceled=%d, succeeded=%d", canceled, succeeded)
			}
		})
	}
}

func BenchmarkLoaderCached(b *testing.B) {
	directory := b.TempDir()
	loader := NewLoader(directory)
	paths := make([]string, 4)
	for index := range paths {
		paths[index] = filepath.Join(directory, fmt.Sprintf("module-%d.js", index))
		if err := os.WriteFile(paths[index], []byte(`export const payload = "`+strings.Repeat("x", 128<<10)+`";`), 0600); err != nil {
			b.Fatal(err)
		}
		if _, err := loader.Module(paths[index]); err != nil {
			b.Fatal(err)
		}
	}
	for _, imports := range []int{1, 4} {
		b.Run(fmt.Sprintf("imports=%d", imports), func(b *testing.B) {
			b.ReportAllocs()
			for b.Loop() {
				session := loader.Session(context.Background())
				for range imports {
					if _, err := session.Module(paths[0]); err != nil {
						b.Fatal(err)
					}
				}
			}
		})
	}
	b.Run("parallel", func(b *testing.B) {
		b.ReportAllocs()
		var workers atomic.Uint64
		b.RunParallel(func(pb *testing.PB) {
			path := paths[(workers.Add(1)-1)%uint64(len(paths))]
			for pb.Next() {
				session := loader.Session(context.Background())
				if _, err := session.Module(path); err != nil {
					b.Fatal(err)
				}
			}
		})
	})
}
