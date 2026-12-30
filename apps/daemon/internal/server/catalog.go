package server

import (
	"context"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"

	"github.com/MoeForge/moego/json"
	"github.com/MoeForge/moego/regexp"

	"newsnext/server/internal/script"
)

var identifier = regexp.MustCompile(`^[\w-]+$`)

type Source struct {
	ID, Revision, SecretID, Directory string
	Modules                           sourceModulePaths
	Definition                        json.RawMessage
	identity                          Object
	Feeds                             map[string]*sourceLoader
	Dependencies                      map[string]string
	baseDependencies                  map[string]string
	feedDependencies                  map[string]map[string]string
	dependencyOrder                   []string
	manifestPath                      string
	loading                           chan struct{}
}
type catalog struct {
	mu                  sync.RWMutex
	refreshMu           sync.Mutex
	config              Config
	logs                *logger
	sources             map[string]*Source
	feeds               map[string]Object
	listings            map[string]func() (json.RawMessage, error)
	radarRevision       uint64
	radar               radarIndex
	events              *eventBus
	dependenciesChanged chan<- struct{}
}

func readJSON(path string) (Object, error) {
	b, err := readBounded(path, 16*1024*1024)
	if err != nil {
		return nil, err
	}
	return decodeJSONObject(path, b)
}

func decodeJSONObject(path string, b []byte) (Object, error) {
	result := Object{}
	if err := json.Unmarshal(b, &result); err != nil || result == nil {
		if err != nil {
			return nil, err
		}
		return nil, fmt.Errorf("Expected object in %s", path)
	}
	return result, nil
}
func readSourceManifest(path string) ([]byte, error) {
	resolved, err := safeFile(filepath.Dir(path), filepath.Base(path))
	if err != nil {
		return nil, err
	}
	return readBounded(resolved, 16<<20)
}
func readBounded(path string, limit int64) ([]byte, error) {
	info, err := os.Stat(path)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, fmt.Errorf("Not a regular file")
	}
	if info.Size() > limit {
		return nil, fail("EFBIG", "File exceeds size limit")
	}
	file, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	b, err := io.ReadAll(io.LimitReader(file, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(b)) > limit {
		return nil, fail("EFBIG", "File exceeds size limit")
	}
	return b, nil
}
func validPackageID(id string) bool {
	return identifier.MatchString(id) && !script.InNodeModules(id)
}

func directories(root string) []string {
	entries, _ := os.ReadDir(root)
	result := []string{}
	for _, entry := range entries {
		if entry.IsDir() && validPackageID(entry.Name()) {
			result = append(result, entry.Name())
		}
	}
	return result
}
func safeFile(root, name string) (string, error) {
	if script.InNodeModules(name) {
		return "", invalid("Files in node_modules are unavailable")
	}
	if name == "" || filepath.IsAbs(name) {
		return "", invalid("File must stay inside its directory")
	}
	for _, segment := range strings.FieldsFunc(name, func(r rune) bool { return r == '/' || r == '\\' }) {
		if segment == "." || segment == ".." {
			return "", invalid("File must stay inside its directory")
		}
	}
	parent, err := filepath.EvalSymlinks(root)
	if err != nil {
		return "", err
	}
	path, err := filepath.EvalSymlinks(filepath.Join(parent, name))
	if err != nil {
		return "", err
	}
	relative, err := filepath.Rel(parent, path)
	if err != nil || relative == ".." || strings.HasPrefix(relative, ".."+string(filepath.Separator)) || filepath.IsAbs(relative) {
		return "", invalid("File must stay inside its directory")
	}
	if script.InNodeModules(relative) {
		return "", invalid("Files in node_modules are unavailable")
	}
	info, err := os.Stat(path)
	if err != nil {
		return "", err
	}
	if !info.Mode().IsRegular() {
		return "", invalid("Path must name a file")
	}
	return path, nil
}
func fileHash(path string) string {
	b, err := os.ReadFile(path)
	if err != nil {
		return ""
	}
	return script.ContentDigest(b)
}
func (s *Source) recordManifestDependencies(definition []byte) {
	s.Dependencies = map[string]string{s.manifestPath: ""}
	if definition != nil {
		s.Dependencies[s.manifestPath] = script.ContentDigest(definition)
	}
	for _, module := range s.Modules {
		s.Dependencies[module] = fileHash(module)
	}
}

func unchanged(inputs map[string]string) bool {
	return dependenciesMatch(inputs, nil)
}

// Reuse hashes verified against disk in the same check. Conditional imports
// outside that graph still need to be read.
func dependenciesMatch(inputs, verified map[string]string) bool {
	for path, hash := range inputs {
		current, ok := verified[path]
		if !ok {
			current = fileHash(path)
		}
		if hash == "" || current != hash {
			return false
		}
	}
	return true
}

func (c *catalog) Refresh(ctx context.Context) error {
	c.refreshMu.Lock()
	defer c.refreshMu.Unlock()
	sources := map[string]*Source{}
	for id, path := range c.scanSources(ctx) {
		previous := c.Source(id)
		if path == "" {
			// Keep the ID visible to storage cleanup, but never choose between conflicting manifests.
			sources[id] = &Source{ID: id, Feeds: map[string]*sourceLoader{}}
			continue
		}
		if previous != nil && previous.manifestPath == path {
			if previous.Feeds == nil || len(previous.Feeds) > 0 && previous.unchanged() {
				sources[id] = previous
				continue
			}
			loaded, err := c.loadSource(ctx, previous)
			if err != nil {
				return err
			}
			sources[id] = loaded
		} else {
			sources[id] = &Source{ID: id, manifestPath: path, loading: make(chan struct{}, 1)}
		}
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	c.mu.Lock()
	for id, next := range sources {
		current := c.sources[id]
		// A request may have resolved an entry while discovery was in progress.
		if current != nil && next.Feeds == nil && current.manifestPath == next.manifestPath {
			sources[id] = current
			continue
		}
		if current != nil && current != next && current.Revision == next.Revision && next.Feeds != nil {
			copy := *next
			// The current snapshot owns replacements and evictions performed
			// while discovery was scanning this same code generation.
			copy.feedDependencies = clone(current.feedDependencies)
			copy.dependencyOrder = append([]string{}, current.dependencyOrder...)
			copy.rebuildDependencies()
			sources[id] = &copy
		}
	}
	feeds := map[string]Object{}
	for _, source := range sources {
		for id, feed := range source.Feeds {
			feeds[id] = feed.descriptor
		}
	}
	indexed := len(c.sources) != len(sources)
	for id, source := range sources {
		if previous := c.sources[id]; previous == nil || previous.manifestPath != source.manifestPath {
			indexed = true
		}
	}
	changed := []string{}
	for id, feed := range feeds {
		previous := c.feeds[id]
		sourceID, _, _ := strings.Cut(id, ":")
		if previous == nil || fingerprint("feed", previous) != fingerprint("feed", feed) || (c.sources[sourceID] != nil && c.sources[sourceID].Revision != sources[sourceID].Revision) {
			changed = append(changed, id)
		}
	}
	for id := range c.feeds {
		if feeds[id] == nil {
			changed = append(changed, id)
		}
	}
	c.sources, c.feeds = sources, feeds
	if indexed || len(changed) > 0 {
		c.radarRevision++
		c.listings = nil
	}
	c.mu.Unlock()
	if indexed || len(changed) > 0 {
		sort.Strings(changed)
		c.events.publish(Event{Name: "source.catalogChanged", Payload: Object{"feedIds": changed}})
	}
	return nil
}

func (c *catalog) scanSources(ctx context.Context) map[string]string {
	root := c.config.Sources
	entries, _ := os.ReadDir(root)
	result := map[string]string{}
	for _, entry := range entries {
		if ctx.Err() != nil {
			break
		}
		path := filepath.Join(root, entry.Name())
		name := strings.TrimSuffix(entry.Name(), filepath.Ext(entry.Name()))
		if entry.IsDir() {
			if script.InNodeModules(entry.Name()) {
				continue
			}
			name = entry.Name()
			path = filepath.Join(path, "source.json")
		} else if filepath.Ext(path) != ".json" || strings.Contains(name, ".test.") || strings.Contains(name, ".spec.") {
			continue
		}
		if name == "rss" || !identifier.MatchString(name) {
			continue
		}
		if info, err := os.Stat(path); err != nil || !info.Mode().IsRegular() {
			continue
		}
		if _, duplicate := result[name]; duplicate {
			c.logs.write("warn", "newsnext::sources", fmt.Sprintf("Skipping duplicate Source ID %q", name))
			result[name] = ""
		} else {
			result[name] = path
		}
	}
	return result
}

func (c *catalog) Feeds() map[string]Object {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return clone(c.feeds)
}
func (c *catalog) Source(id string) *Source { c.mu.RLock(); defer c.mu.RUnlock(); return c.sources[id] }
func (c *catalog) SourceCount() int         { c.mu.RLock(); defer c.mu.RUnlock(); return len(c.sources) }

func (c *catalog) RecordDependencies(id, revision, feedKey, inputKey string, dependencies map[string]string) (bool, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	current := c.sources[id]
	if current == nil || current.Revision != revision {
		return false, false
	}
	copy := *current
	var evicted bool
	copy.feedDependencies, copy.dependencyOrder, evicted = recordDependencyGraph(current.feedDependencies, current.dependencyOrder, feedKey+":"+inputKey, dependencies)
	copy.rebuildDependencies()
	changed := canonical(copy.Dependencies) != canonical(current.Dependencies)
	c.sources[id] = &copy
	return changed, evicted
}

func (s *Source) rebuildDependencies() {
	s.Dependencies = combineDependencyGraphs(s.baseDependencies, s.feedDependencies)
}

func (s *Source) unchanged() bool {
	// Hashes of resolved files alone miss a retargeted module symlink.
	for ref, path := range s.Modules {
		current, err := filepath.EvalSymlinks(filepath.Join(s.Directory, ref))
		if err != nil || current != path {
			return false
		}
	}
	// A missing dependency invalidates its last observed hash only once.
	for path, hash := range s.Dependencies {
		if fileHash(path) != hash {
			return false
		}
	}
	return true
}

// ReadFeed distinguishes an unresolved Source from a conclusively missing Feed.
func (c *catalog) ReadFeed(id string) (definition Object, pending bool) {
	c.mu.RLock()
	defer c.mu.RUnlock()
	definition = clone(c.feeds[id])
	sourceID, _, _ := strings.Cut(id, ":")
	source := c.sources[sourceID]
	return definition, definition == nil && source != nil && source.Feeds == nil
}
