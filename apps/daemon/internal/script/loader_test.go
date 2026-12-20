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
	entry := filepath.Join(dir, "index.mjs")
	if err := os.WriteFile(entry, []byte("export default () => 42"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := engine.Run(t.Context(), "execute", Object{"kind": "eval", "script": "return 1"}, dir, Host{}); err == nil {
		t.Fatal("Unexpected legacy script entrypoint")
	}
	if _, err := engine.Run(t.Context(), "runAction", Object{"entry": entry}, "", Host{}); err == nil {
		t.Fatal("Missing Action directory fell back to the working directory")
	}
	// A module compiled by an Action must stay unavailable to a later eval.
	if _, err := engine.Run(t.Context(), "runAction", Object{"entry": entry}, dir, Host{}); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{
		"node:fs", "node:fs/promises", "fs", "fs/promises", "node:child_process",
		entry, (&url.URL{Scheme: "file", Path: filepath.ToSlash(entry)}).String(),
		"./index.mjs", "./action-executor.js", "./eval-executor.js", "@newsnext/sdk/internal/host",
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

func TestLoaderSessionPinsImportsAndInvalidatesChangedDependencies(t *testing.T) {
	directory := t.TempDir()
	loader := NewLoader(filepath.Join(directory, "resources"))
	entry := filepath.Join(directory, "entry.mjs")
	dependency := filepath.Join(directory, "dependency.mjs")
	for path, source := range map[string]string{
		entry:      `import {value} from './dependency.mjs'; export default value;`,
		dependency: `export const value = 'before';`,
	} {
		if err := os.WriteFile(path, []byte(source), 0600); err != nil {
			t.Fatal(err)
		}
	}
	session := loader.Session(context.Background())
	before, err := session.Module(entry)
	if err != nil {
		t.Fatal(err)
	}
	dependencies := session.Dependencies()
	if len(dependencies) != 2 || dependencies[dependency] != fileDigest(dependency) {
		t.Fatalf("Import dependencies missing: %v", dependencies)
	}
	info, err := os.Stat(dependency)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(dependency, []byte(`export const value = 'after!';`), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(dependency, info.ModTime(), info.ModTime()); err != nil {
		t.Fatal(err)
	}
	if pinned, err := session.Module(entry); err != nil || pinned != before || session.Dependencies()[dependency] != dependencies[dependency] {
		t.Fatalf("An execution changed its imported module: %v", err)
	}
	next := loader.Session(context.Background())
	after, err := next.Module(entry)
	if err != nil || after == before || next.Dependencies()[dependency] != fileDigest(dependency) {
		t.Fatalf("A changed dependency reused stale code: %v", err)
	}
	if err := os.Remove(dependency); err != nil {
		t.Fatal(err)
	}
	if _, err := loader.Session(context.Background()).Module(entry); err == nil {
		t.Fatal("A missing dependency reused cached code")
	}
	if err := os.WriteFile(dependency, []byte(`export const value = 'restored';`), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := loader.Session(context.Background()).Module(entry); err != nil {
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
	for _, authored := range []bool{false, true} {
		t.Run(fmt.Sprintf("authored=%t", authored), func(t *testing.T) {
			directory := t.TempDir()
			resources := directory
			if authored {
				resources = filepath.Join(directory, "resources")
			}
			path := filepath.Join(directory, "module.js")
			var source strings.Builder
			for index := range 8000 {
				fmt.Fprintf(&source, "export const value%d = %d;\n", index, index)
			}
			if err := os.WriteFile(path, []byte(source.String()), 0600); err != nil {
				t.Fatal(err)
			}
			loader := NewLoader(resources)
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
