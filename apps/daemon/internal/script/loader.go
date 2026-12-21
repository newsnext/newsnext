package script

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"

	"github.com/MoeForge/moejs"
	"github.com/MoeForge/moejs/node"
)

type compiled struct {
	module *moejs.Module
	digest string
}
type moduleLoad struct {
	ctx    context.Context
	done   chan struct{}
	result compiled
	err    error
}
type Loader struct {
	Directory string
	ctx       context.Context
	mu        *sync.Mutex
	used      map[string]compiled
	modules   map[string]compiled
	loading   map[string]*moduleLoad
	readRoots []string
}

func NewLoader(directory string) *Loader {
	return &Loader{Directory: directory, ctx: context.Background(), modules: map[string]compiled{}, loading: map[string]*moduleLoad{}, mu: &sync.Mutex{}, used: map[string]compiled{}}
}

func (l *Loader) Session(ctx context.Context) *Loader {
	return &Loader{Directory: l.Directory, ctx: ctx, mu: l.mu, modules: l.modules, loading: l.loading, used: map[string]compiled{}}
}

func (l *Loader) restrictImports(directory string) error {
	return l.restrictRoots(directory, l.Directory)
}

func (l *Loader) restrictRoots(roots ...string) error {
	for _, root := range roots {
		absolute, err := filepath.Abs(root)
		if err != nil {
			return err
		}
		resolved, err := filepath.EvalSymlinks(absolute)
		if err != nil {
			return err
		}
		l.readRoots = append(l.readRoots, resolved)
	}
	return nil
}

// InNodeModules matches a complete path segment even on case-insensitive volumes.
func InNodeModules(path string) bool {
	for part := range strings.SplitSeq(filepath.ToSlash(path), "/") {
		if strings.EqualFold(part, "node_modules") {
			return true
		}
	}
	return false
}

func checkModuleExtension(path string, bundled bool) error {
	ext := filepath.Ext(path)
	if ext == ".js" || !bundled && ext == ".ts" {
		return nil
	}
	return fmt.Errorf("Cannot import %q: expected a .js or .ts module", filepath.Base(path))
}

func (l *Loader) allowImport(path string) error {
	if err := checkModuleExtension(path, false); err != nil || len(l.readRoots) == 0 {
		return err
	}
	resolved, err := filepath.EvalSymlinks(path)
	if err != nil {
		return err
	}
	for i, root := range l.readRoots {
		relative, err := filepath.Rel(root, resolved)
		if err == nil && relative != ".." && !strings.HasPrefix(relative, ".."+string(filepath.Separator)) {
			if InNodeModules(relative) {
				return fmt.Errorf("Cannot import %q from node_modules", relative)
			}
			// The runtime directory also contains native binaries and assets.
			return checkModuleExtension(resolved, i != 0)
		}
	}
	return fmt.Errorf("Script imports must stay in the package directory or bundled runtime")
}

var scriptEntrypoints = map[string]string{
	"@newsnext/sdk":           "sdk-client.js",
	"@newsnext/sdk/plugin":    "plugin-api.js",
	"@newsnext/sdk/analytics": "analytics-api.js",
	"@newsnext/sdk/fetch":     "fetch-api.js",
	"@newsnext/sdk/source":    "source-api.js",
}

func hostModule(name string) bool {
	_, sdk := scriptEntrypoints[name]
	return sdk || name == "node:buffer"
}

// Static and dynamic imports share one resolver. The host supplies absolute entry paths.
func checkFileImport(name string) error {
	local := filepath.IsAbs(name) || strings.HasPrefix(name, "./") || strings.HasPrefix(name, "../")
	if !local || InNodeModules(name) {
		return fmt.Errorf("Module %q is unavailable. Use local files or host modules without node_modules", name)
	}
	return nil
}

// Eval can load public SDK modules and Buffer. Only shipped modules may
// resolve their own statically linked chunks, never a path supplied by eval.
func evalResolver(resolve moejs.Resolver) moejs.Resolver {
	return func(referrer moejs.Referrer, specifier string) (*moejs.Module, error) {
		if hostModule(specifier) {
			return resolve(referrer, specifier)
		}
		if module, ok := referrer.(*moejs.Module); ok && slices.Contains(module.Requests(), specifier) {
			return resolve(referrer, specifier)
		}
		return nil, fmt.Errorf("Module %q is unavailable in eval", specifier)
	}
}

func (l *Loader) Resolve(referrer moejs.Referrer, specifier string) (*moejs.Module, error) {
	if specifier == "node:buffer" {
		return node.Resolver(nil)(referrer, specifier)
	}
	if strings.HasPrefix(specifier, "node:") || strings.HasPrefix(specifier, "bun:") || specifier == "bun" {
		return nil, fmt.Errorf("Script module %s is unavailable in moejs", specifier)
	}
	if file, ok := scriptEntrypoints[specifier]; ok {
		return l.Module(filepath.Join(l.Directory, file))
	}
	if strings.HasPrefix(specifier, "@newsnext/") {
		return nil, fmt.Errorf("Module %s is not a public script entrypoint", specifier)
	}
	path := specifier
	if strings.HasPrefix(path, "file:") {
		u, err := url.Parse(path)
		if err != nil {
			return nil, err
		}
		path = filepath.FromSlash(u.Path)
	}
	if err := checkFileImport(path); err != nil {
		return nil, err
	}
	if !filepath.IsAbs(path) {
		base := l.Directory
		if referrer != nil {
			base = filepath.Dir(referrer.Name())
		}
		path = filepath.Join(base, path)
	}
	return l.Module(path)
}

func (l *Loader) Meta(r *moejs.Realm, m *moejs.Module, meta *moejs.Object) error {
	u := (&url.URL{Scheme: "file", Path: filepath.ToSlash(m.Name())}).String()
	for key, value := range map[string]moejs.Value{"url": moejs.String(u), "dirname": moejs.String(filepath.Dir(m.Name())), "filename": moejs.String(m.Name()), "main": moejs.Bool(false)} {
		if err := meta.SetProp(r, r.KeyFromGoString(key), value); err != nil {
			return err
		}
	}
	return nil
}

// ContentDigest identifies the exact bytes used by compiled modules and manifest dependencies.
func ContentDigest(content []byte) string {
	sum := sha256.Sum256(content)
	return hex.EncodeToString(sum[:])
}

func (l *Loader) Module(path string) (*moejs.Module, error) {
	path = filepath.Clean(path)
	if err := l.allowImport(path); err != nil {
		return nil, err
	}
	for {
		if err := context.Cause(l.ctx); err != nil {
			return nil, err
		}
		l.mu.Lock()
		if used, ok := l.used[path]; ok {
			l.mu.Unlock()
			return used.module, nil
		}
		if pending := l.loading[path]; pending != nil {
			l.mu.Unlock()
			select {
			case <-l.ctx.Done():
				return nil, context.Cause(l.ctx)
			case <-pending.done:
			}
			if err := context.Cause(l.ctx); err != nil {
				return nil, err
			}
			// A canceled execution must not cancel another execution's import.
			if pending.err != nil && context.Cause(pending.ctx) != nil {
				continue
			}
			if pending.err != nil {
				return nil, pending.err
			}
			l.mu.Lock()
			l.used[path] = pending.result
			l.mu.Unlock()
			return pending.result.module, nil
		}
		pending := &moduleLoad{ctx: l.ctx, done: make(chan struct{})}
		l.loading[path] = pending
		previous := l.modules[path]
		l.mu.Unlock()

		result, err := l.load(path, previous)
		if canceled := context.Cause(l.ctx); canceled != nil {
			err = canceled
		}
		l.mu.Lock()
		if err == nil {
			if _, exists := l.modules[path]; !exists && len(l.modules) >= 256 {
				for key := range l.modules {
					delete(l.modules, key)
					break
				}
			}
			l.modules[path] = result
			l.used[path] = result
		}
		pending.result, pending.err = result, err
		delete(l.loading, path)
		close(pending.done)
		l.mu.Unlock()
		return result.module, err
	}
}

// Cache unlinked modules by path and content. moejs resolves each import
// through the current session, including imports of unchanged modules.
func (l *Loader) load(path string, previous compiled) (compiled, error) {
	info, err := os.Stat(path)
	if err != nil {
		return compiled{}, err
	}
	if !info.Mode().IsRegular() || info.Size() > 16<<20 {
		return compiled{}, fmt.Errorf("Script module is not a regular file within 16 MiB: %s", path)
	}
	content, err := os.ReadFile(path)
	if err != nil {
		return compiled{}, err
	}
	digest := ContentDigest(content)
	if previous.module != nil && previous.digest == digest {
		return previous, nil
	}
	mod, err := moejs.CompileWith(path, string(content), moejs.CompileOptions{
		Context: l.ctx, TypeScript: filepath.Ext(path) == ".ts",
	})
	if err != nil {
		return compiled{}, err
	}
	return compiled{module: mod, digest: digest}, nil
}

func (l *Loader) Dependencies() map[string]string {
	l.mu.Lock()
	defer l.mu.Unlock()
	result := map[string]string{}
	for path, used := range l.used {
		rel, err := filepath.Rel(l.Directory, path)
		if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
			result[path] = used.digest
		}
	}
	return result
}
