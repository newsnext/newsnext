package script

import (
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
type Loader struct {
	Directory string
	mu        *sync.Mutex
	used      map[string]string
	modules   map[string]compiled
}

// Static and dynamic imports must resolve to the same compiled module.
var compiledCryptoModule = sync.OnceValues(func() (*moejs.Module, error) {
	return moejs.Compile("node:crypto", cryptoModule)
})

func NewLoader(directory string) *Loader {
	return &Loader{Directory: directory, modules: map[string]compiled{}, mu: &sync.Mutex{}, used: map[string]string{}}
}

func (l *Loader) Session() *Loader {
	return &Loader{Directory: l.Directory, mu: l.mu, modules: l.modules, used: map[string]string{}}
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
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

func (l *Loader) Module(path string) (*moejs.Module, error) {
	path = filepath.Clean(path)
	l.mu.Lock()
	defer l.mu.Unlock()
	if previous, ok := l.modules[path]; ok {
		valid := true
		for file, hash := range previous.dependencies {
			if fileDigest(file) != hash {
				valid = false
				break
			}
		}
		if valid {
			for path, hash := range previous.dependencies {
				l.used[path] = hash
			}
			return previous.module, nil
		}
	}
	info, err := os.Stat(path)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() || info.Size() > 16<<20 {
		return nil, fmt.Errorf("Script module is not a regular file within 16 MiB: %s", path)
	}
	dependencies := map[string]string{path: fileDigest(path)}
	content, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	// Shipped modules have already been bundled; author modules resolve their
	// own relative files and installed packages through esbuild's resolver.
	rel, _ := filepath.Rel(l.Directory, path)
	if strings.HasPrefix(rel, ".."+string(filepath.Separator)) || rel == ".." {
		result := api.Build(api.BuildOptions{EntryPoints: []string{path}, AbsWorkingDir: filepath.Dir(path), Bundle: true, Write: false, Format: api.FormatESModule, Platform: api.PlatformNeutral, Target: api.ES2024, Metafile: true, External: []string{"node:*", "fs", "fs/promises", "buffer", "crypto", "@newsnext/sdk", "@newsnext/sdk/*"}, LogLevel: api.LogLevelSilent})
		if len(result.Errors) > 0 {
			return nil, fmt.Errorf("%s: %s", path, result.Errors[0].Text)
		}
		content = result.OutputFiles[0].Contents
		var metadata struct {
			Inputs map[string]any `json:"inputs"`
		}
		if err := json.Unmarshal([]byte(result.Metafile), &metadata); err != nil {
			return nil, err
		}
		for file := range metadata.Inputs {
			if !filepath.IsAbs(file) {
				file = filepath.Join(filepath.Dir(path), file)
			}
			dependencies[file] = fileDigest(file)
		}
	}
	mod, err := moejs.Compile(path, string(content))
	if err != nil {
		return nil, err
	}
	if len(l.modules) >= 256 {
		for key := range l.modules {
			delete(l.modules, key)
			break
		}
	}
	l.modules[path] = compiled{mod, dependencies}
	for path, hash := range dependencies {
		l.used[path] = hash
	}
	return mod, nil
}

func (l *Loader) Dependencies() map[string]string {
	l.mu.Lock()
	defer l.mu.Unlock()
	result := map[string]string{}
	for path, hash := range l.used {
		rel, _ := filepath.Rel(l.Directory, path)
		if rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
			result[path] = hash
		}
	}
	return result
}
