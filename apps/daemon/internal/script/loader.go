package script

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/MoeForge/moejs"
	"github.com/evanw/esbuild/pkg/api"
)

type compiled struct {
	module       *moejs.Module
	dependencies map[string]string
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
}

// Static and dynamic imports must resolve to the same compiled module.
var compiledCryptoModule = sync.OnceValues(func() (*moejs.Module, error) {
	return moejs.Compile("node:crypto", cryptoModule)
})

func NewLoader(directory string) *Loader {
	return &Loader{Directory: directory, ctx: context.Background(), modules: map[string]compiled{}, loading: map[string]*moduleLoad{}, mu: &sync.Mutex{}, used: map[string]compiled{}}
}

func (l *Loader) Session(ctx context.Context) *Loader {
	return &Loader{Directory: l.Directory, ctx: ctx, mu: l.mu, modules: l.modules, loading: l.loading, used: map[string]compiled{}}
}

func (l *Loader) Resolve(referrer moejs.Referrer, specifier string) (*moejs.Module, error) {
	if specifier == "node:crypto" || specifier == "crypto" {
		return compiledCryptoModule()
	}
	if strings.HasPrefix(specifier, "node:") || strings.HasPrefix(specifier, "bun:") || specifier == "bun" {
		return nil, fmt.Errorf("Script module %s is unavailable in moejs", specifier)
	}
	aliases := map[string]string{"@newsnext/sdk": "sdk-client.js", "@newsnext/sdk/runtime": "sdk-client.js", "@newsnext/sdk/analytics": "analytics-api.js", "@newsnext/sdk/source": "source-api.js", "@newsnext/sdk/source/transforms": "source-api.js", "@newsnext/sdk/fetch": "fetch-api.js"}
	if file, ok := aliases[specifier]; ok {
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

func fileDigest(path string) string {
	b, err := os.ReadFile(path)
	if err != nil {
		return ""
	}
	return contentDigest(b)
}

func contentDigest(content []byte) string {
	sum := sha256.Sum256(content)
	return hex.EncodeToString(sum[:])
}

func (l *Loader) Module(path string) (*moejs.Module, error) {
	path = filepath.Clean(path)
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

// Only cache bookkeeping holds the shared lock; file I/O and compilation are per module.
func (l *Loader) load(path string, previous compiled) (compiled, error) {
	if previous.module != nil {
		valid := true
		for file, hash := range previous.dependencies {
			if err := context.Cause(l.ctx); err != nil {
				return compiled{}, err
			}
			if fileDigest(file) != hash {
				valid = false
				break
			}
		}
		if valid {
			return previous, nil
		}
	}
	info, err := os.Stat(path)
	if err != nil {
		return compiled{}, err
	}
	if !info.Mode().IsRegular() || info.Size() > 16<<20 {
		return compiled{}, fmt.Errorf("Script module is not a regular file within 16 MiB: %s", path)
	}
	dependencies := map[string]string{}
	var content []byte
	// Shipped modules have already been bundled; author modules resolve their
	// own relative files and installed packages through esbuild's resolver.
	rel, _ := filepath.Rel(l.Directory, path)
	if strings.HasPrefix(rel, ".."+string(filepath.Separator)) || rel == ".." {
		build, err := api.Context(api.BuildOptions{
			EntryPoints: []string{path}, AbsWorkingDir: filepath.Dir(path),
			Bundle: true, Write: false, Format: api.FormatESModule,
			Platform: api.PlatformNeutral, Target: api.ES2024, Metafile: true,
			External: []string{"node:*", "fs", "fs/promises", "buffer", "crypto", "@newsnext/sdk", "@newsnext/sdk/*"},
			LogLevel: api.LogLevelSilent,
			Plugins: []api.Plugin{{Name: "execution-context", Setup: func(build api.PluginBuild) {
				build.OnStart(func() (api.OnStartResult, error) { return api.OnStartResult{}, l.ctx.Err() })
			}}},
		})
		if err != nil {
			return compiled{}, err
		}
		defer build.Dispose()
		stop := context.AfterFunc(l.ctx, build.Cancel)
		defer stop()
		result := build.Rebuild()
		if err := context.Cause(l.ctx); err != nil {
			return compiled{}, err
		}
		if len(result.Errors) > 0 {
			return compiled{}, fmt.Errorf("%s: %s", path, result.Errors[0].Text)
		}
		content = result.OutputFiles[0].Contents
		var metadata struct {
			Inputs map[string]any `json:"inputs"`
		}
		if err := json.Unmarshal([]byte(result.Metafile), &metadata); err != nil {
			return compiled{}, err
		}
		for file := range metadata.Inputs {
			if err := context.Cause(l.ctx); err != nil {
				return compiled{}, err
			}
			if !filepath.IsAbs(file) {
				file = filepath.Join(filepath.Dir(path), file)
			}
			dependencies[file] = fileDigest(file)
		}
	} else {
		content, err = os.ReadFile(path)
		if err != nil {
			return compiled{}, err
		}
		dependencies[path] = contentDigest(content)
	}
	mod, err := moejs.CompileWith(path, string(content), moejs.CompileOptions{Context: l.ctx})
	if err != nil {
		return compiled{}, err
	}
	return compiled{mod, dependencies}, nil
}

func (l *Loader) Dependencies() map[string]string {
	l.mu.Lock()
	defer l.mu.Unlock()
	result := map[string]string{}
	for _, used := range l.used {
		for path, hash := range used.dependencies {
			rel, _ := filepath.Rel(l.Directory, path)
			if rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
				result[path] = hash
			}
		}
	}
	return result
}
