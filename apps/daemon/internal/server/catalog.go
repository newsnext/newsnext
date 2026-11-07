package server

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"newsnext/server/internal/script"
)

var identifier = regexp.MustCompile(`^[\w-]+$`)

type Source struct {
	ID, Entry, Path, Revision, SecretID string
	Definition                          json.RawMessage
	Feeds                               map[string]Object
	Dependencies                        map[string]string
}
type Plugin struct {
	ID        string   `json:"id"`
	Name      string   `json:"name"`
	Actions   []string `json:"actions"`
	Insights  []string `json:"insights"`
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
	mu            sync.RWMutex
	refreshMu     sync.Mutex
	config        Config
	engine        *script.Engine
	logs          *logger
	sources       map[string]*Source
	feeds         map[string]Object
	radarRevision uint64
	plugins       []Plugin
	events        *eventBus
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
	sources := map[string]*Source{}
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
		plugin := Plugin{ID: id, Name: text(manifest["name"]), Directory: directory, Actions: directories(filepath.Join(directory, "actions")), Insights: directories(filepath.Join(directory, "insights")), Sources: []string{}}
		for _, source := range c.scanSources(ctx, filepath.Join(directory, "sources")) {
			plugin.Sources = append(plugin.Sources, source.ID)
			if sources[source.ID] == nil {
				sources[source.ID] = source
			}
		}
		plugins = append(plugins, plugin)
	}
	for _, source := range c.scanSources(ctx, c.config.Sources) {
		sources[source.ID] = source
	}
	feeds := map[string]Object{}
	for _, source := range sources {
		for id, feed := range source.Feeds {
			feeds[id] = feed
		}
	}
	c.mu.Lock()
	for id, next := range sources {
		if current := c.sources[id]; current != nil && current.Revision == next.Revision {
			copy := *next
			copy.Dependencies = clone(next.Dependencies)
			for path, hash := range current.Dependencies {
				if _, ok := copy.Dependencies[path]; !ok {
					copy.Dependencies[path] = hash
				}
			}
			sources[id] = &copy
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
	if len(changed) > 0 {
		c.radarRevision++
	}
	c.mu.Unlock()
	if len(changed) > 0 {
		sort.Strings(changed)
		c.events.publish(Event{Name: "source.catalogChanged", Payload: Object{"feedIds": changed}})
	}
	return nil
}
func (c *catalog) scanSources(ctx context.Context, root string) []*Source {
	entries, _ := os.ReadDir(root)
	result := []*Source{}
	for _, entry := range entries {
		path := filepath.Join(root, entry.Name())
		name := strings.TrimSuffix(entry.Name(), filepath.Ext(entry.Name()))
		if entry.IsDir() {
			name = entry.Name()
			path = ""
			for _, candidate := range []string{"index.js", "index.mjs", "index.ts"} {
				p := filepath.Join(root, entry.Name(), candidate)
				if info, err := os.Stat(p); err == nil && info.Mode().IsRegular() {
					path = p
					break
				}
			}
		}
		if path == "" || !identifier.MatchString(name) {
			continue
		}
		extension := filepath.Ext(path)
		if extension != ".json" && extension != ".js" && extension != ".mjs" && extension != ".ts" {
			continue
		}
		c.mu.RLock()
		previous := c.sources[name]
		c.mu.RUnlock()
		valid := previous != nil && previous.Path == path
		for file, hash := range func() map[string]string {
			if previous == nil {
				return nil
			}
			return previous.Dependencies
		}() {
			if fileHash(file) != hash {
				valid = false
				break
			}
		}
		if valid {
			result = append(result, previous)
			continue
		}
		source := &Source{ID: name, Entry: path, Path: path, Feeds: map[string]Object{}, Dependencies: map[string]string{path: fileHash(path)}}
		if previous != nil && previous.Path == path {
			for file := range previous.Dependencies {
				source.Dependencies[file] = fileHash(file)
			}
		}
		input := Object{"sourceId": name}
		if extension == ".json" {
			b, err := readBounded(path, 16*1024*1024)
			if err != nil {
				continue
			}
			source.Definition = b
			input["source"] = json.RawMessage(b)
			source.Entry = ""
		} else {
			input["entry"] = path
		}
		execution, cancel := context.WithTimeout(ctx, 15*time.Second)
		output, err := c.engine.Run(execution, "catalog", input, filepath.Dir(path), script.Host{}, nil, parseXML)
		cancel()
		if err != nil {
			c.logs.write("warn", "newsnext::sources", fmt.Sprintf("Skipping Source %s: %v", name, err))
			continue
		}
		var descriptors []Object
		if json.Unmarshal(output.Value, &descriptors) != nil {
			continue
		}
		for _, feed := range descriptors {
			source.Feeds[text(feed["id"])] = feed
		}
		for path, hash := range output.Dependencies {
			source.Dependencies[path] = hash
		}
		source.Revision = fingerprint("source-module", source.Dependencies)
		result = append(result, source)
	}
	return result
}
func (c *catalog) HasFeeds() bool {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return len(c.feeds) > 0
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

func (c *catalog) RecordDependencies(id, revision string, dependencies map[string]string) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	current := c.sources[id]
	if current == nil || current.Revision != revision {
		return false
	}
	copy := *current
	copy.Dependencies = clone(current.Dependencies)
	changed := false
	for path, hash := range dependencies {
		if _, ok := copy.Dependencies[path]; !ok {
			copy.Dependencies[path] = hash
			changed = true
		}
	}
	if changed {
		c.sources[id] = &copy
	}
	return changed
}

func (c *catalog) Feed(id string) Object {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return clone(c.feeds[id])
}
