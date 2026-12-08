package server

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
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
	Modules                           map[string]string
	Definition                        json.RawMessage
	Feeds                             map[string]Object
	requestNetworks                   map[string][]feedNetworkRule
	imageProxy                        map[string][]feedNetworkRule
	Dependencies                      map[string]string
	baseDependencies                  map[string]string
	feedDependencies                  map[string]map[string]string
	dependencyOrder                   []string
	Paths                             []string
	loading                           chan struct{}
}
type Plugin struct {
	ID        string   `json:"id"`
	Name      string   `json:"name"`
	Actions   []string `json:"actions"`
	Widgets   []string `json:"widgets"`
	Sources   []string `json:"sources"`
	Directory string   `json:"-"`
}
type localAction struct {
	Name         string `json:"name"`
	Description  string `json:"description"`
	Kind         string `json:"kind"`
	InputSchema  Object `json:"inputSchema"`
	OutputSchema Object `json:"outputSchema"`
	PluginID     string `json:"pluginId,omitempty"`
	PluginName   string `json:"pluginName,omitempty"`
	Directory    string `json:"-"`
}
type catalog struct {
	mu                  sync.RWMutex
	refreshMu           sync.Mutex
	config              Config
	engine              *script.Engine
	logs                *logger
	sources             map[string]*Source
	feeds               map[string]Object
	radarRevision       uint64
	plugins             []Plugin
	events              *eventBus
	dependenciesChanged chan<- struct{}
}

func readJSON(path string) (Object, error) {
	b, err := readBounded(path, 16*1024*1024)
	if err != nil {
		return nil, err
	}
	result := Object{}
	if err := json.Unmarshal(b, &result); err != nil || result == nil {
		if err != nil {
			return nil, err
		}
		return nil, fmt.Errorf("Expected object in %s", path)
	}
	return result, nil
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
func directories(root string) []string {
	entries, _ := os.ReadDir(root)
	result := []string{}
	for _, entry := range entries {
		if entry.IsDir() && identifier.MatchString(entry.Name()) {
			result = append(result, entry.Name())
		}
	}
	sort.Strings(result)
	return result
}
func safeFile(root, name string) (string, error) {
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
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}
func (c *catalog) Refresh(ctx context.Context) error {
	c.refreshMu.Lock()
	defer c.refreshMu.Unlock()
	plugins := []Plugin{}
	paths := map[string][]string{}
	for _, id := range directories(c.config.Plugins) {
		directory := filepath.Join(c.config.Plugins, id)
		manifest, err := readJSON(filepath.Join(directory, "plugin.json"))
		if err == nil {
			err = validate("plugin", manifest)
		}
		if err != nil {
			c.logs.write("warn", "newsnext::plugins", fmt.Sprintf("Skipping plugin %s: %v", id, err))
			continue
		}
		plugin := Plugin{ID: id, Name: text(manifest["name"]), Directory: directory, Actions: directories(filepath.Join(directory, "actions")), Widgets: directories(filepath.Join(directory, "widgets")), Sources: []string{}}
		for _, source := range c.scanSources(ctx, filepath.Join(directory, "sources")) {
			plugin.Sources = append(plugin.Sources, source.ID)
			paths[source.ID] = append(paths[source.ID], source.Path)
		}
		plugins = append(plugins, plugin)
	}
	for _, source := range c.scanSources(ctx, c.config.Sources) {
		paths[source.ID] = append([]string{source.Path}, paths[source.ID]...)
	}
	sources := map[string]*Source{}
	for id, entries := range paths {
		previous := c.Source(id)
		if previous != nil && slices.Equal(previous.Paths, entries) {
			if previous.Feeds == nil || len(previous.Feeds) > 0 && dependenciesUnchanged(previous.Dependencies) {
				sources[id] = previous
				continue
			}
			loaded, err := c.loadSource(ctx, previous)
			if err != nil {
				return err
			}
			sources[id] = loaded
		} else {
			sources[id] = &Source{ID: id, Paths: entries, loading: make(chan struct{}, 1)}
		}
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	c.mu.Lock()
	for id, next := range sources {
		current := c.sources[id]
		// A request may have resolved an entry while discovery was in progress.
		if current != nil && next.Feeds == nil && slices.Equal(current.Paths, next.Paths) {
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
			feeds[id] = feed
		}
	}
	indexed := len(c.sources) != len(sources)
	for id, source := range sources {
		if previous := c.sources[id]; previous == nil || !slices.Equal(previous.Paths, source.Paths) {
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
	c.sources, c.feeds, c.plugins = sources, feeds, plugins
	if indexed || len(changed) > 0 {
		c.radarRevision++
	}
	c.mu.Unlock()
	if indexed || len(changed) > 0 {
		sort.Strings(changed)
		c.events.publish(Event{Name: "source.catalogChanged", Payload: Object{"feedIds": changed}})
	}
	return nil
}

type sourceEntry struct{ ID, Path string }

func (c *catalog) scanSources(ctx context.Context, root string) []sourceEntry {
	entries, _ := os.ReadDir(root)
	result := []sourceEntry{}
	for _, entry := range entries {
		if ctx.Err() != nil {
			break
		}
		path := filepath.Join(root, entry.Name())
		name := strings.TrimSuffix(entry.Name(), filepath.Ext(entry.Name()))
		if entry.IsDir() {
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
		result = append(result, sourceEntry{ID: name, Path: path})
	}
	return result
}
func (c *catalog) RadarRevision() uint64 {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.radarRevision
}
func (c *catalog) Feeds() map[string]Object {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return clone(c.feeds)
}
func (c *catalog) Source(id string) *Source { c.mu.RLock(); defer c.mu.RUnlock(); return c.sources[id] }
func (c *catalog) Plugins() []Plugin {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return append([]Plugin{}, c.plugins...)
}
func (c *catalog) Actions(plugin bool) []localAction {
	roots := []Plugin{{Directory: c.config.Root}}
	if plugin {
		roots = c.Plugins()
	}
	result := []localAction{}
	for _, root := range roots {
		directory := c.config.Actions
		if plugin {
			directory = filepath.Join(root.Directory, "actions")
		}
		for _, name := range directories(directory) {
			manifest, err := readJSON(filepath.Join(directory, name, "action.json"))
			if err == nil {
				err = validate("action", manifest)
			}
			if err != nil {
				c.logs.write("warn", "newsnext::actions", fmt.Sprintf("Skipping Action %s: %v", name, err))
				continue
			}
			fullName := name
			if plugin {
				fullName = root.ID + "." + name
			}
			result = append(result, localAction{Name: fullName, Description: text(manifest["description"]), Kind: "command", InputSchema: object(manifest["inputSchema"]), OutputSchema: object(manifest["outputSchema"]), PluginID: root.ID, PluginName: root.Name, Directory: filepath.Join(directory, name)})
		}
	}
	return result
}

func (c *catalog) SourceCount() int { c.mu.RLock(); defer c.mu.RUnlock(); return len(c.sources) }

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

// A removed dependency invalidates its last observed hash once. Keeping an
// absent path stable lets the next successful execution replace its graph.
func dependenciesUnchanged(dependencies map[string]string) bool {
	for path, hash := range dependencies {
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
