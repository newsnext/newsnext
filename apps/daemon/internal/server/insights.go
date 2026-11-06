package server

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"golang.org/x/sync/singleflight"
)

type insights struct {
	app          *Server
	mu           sync.RWMutex
	refreshMu    sync.Mutex
	entries      []Object
	locations    map[string]string
	dependencies map[string]map[string]string
	running      singleflight.Group
}

func newInsights(app *Server) *insights {
	return &insights{app: app, entries: []Object{}, locations: map[string]string{}, dependencies: map[string]map[string]string{}}
}
func (i *insights) allLocations() map[string]string {
	result := map[string]string{}
	for _, plugin := range i.app.catalog.Plugins() {
		for _, id := range directories(filepath.Join(plugin.Directory, "insights")) {
			result[id] = filepath.Join(plugin.Directory, "insights", id)
		}
	}
	for _, id := range directories(i.app.Config.Insights) {
		result[id] = filepath.Join(i.app.Config.Insights, id)
	}
	return result
}
func (i *insights) manifest(directory string, dataOnly bool) (Object, error) {
	path, err := safeFile(directory, "insight.json")
	if err != nil {
		return nil, err
	}
	manifest, err := readJSON(path)
	if err != nil {
		return nil, err
	}
	checked := manifest
	if dataOnly {
		checked = Object{}
		for _, key := range []string{"params", "data"} {
			if value, ok := manifest[key]; ok {
				checked[key] = value
			}
		}
	}
	if err := validate("insight", checked); err != nil {
		return nil, err
	}
	data := object(manifest["data"])
	queries := object(data["queries"])
	normalized := Object{}
	for name, value := range queries {
		if !identifier.MatchString(name) {
			return nil, invalid("Invalid Insight query name")
		}
		query := clone(object(value))
		if query["type"] != "file" {
			for key, value := range (Object{"keyword": nil, "deduplicateBy": nil, "direction": "desc", "limit": 80, "window": nil}) {
				if query[key] == nil {
					query[key] = value
				}
			}
			if query["type"] == "latest" {
				if query["orderBy"] == nil {
					query["orderBy"] = "publishedAt"
				}
			} else {
				for key, value := range (Object{"boardIds": []string{}, "cardIds": []string{}, "from": nil, "to": nil, "searchIn": "title"}) {
					if query[key] == nil {
						query[key] = value
					}
				}
			}
		}
		normalized[name] = query
	}
	_, scriptErr := safeFile(directory, "data.mjs")
	if scriptErr != nil && !os.IsNotExist(scriptErr) {
		return nil, scriptErr
	}
	_, viewErr := safeFile(directory, "index.html")
	if viewErr != nil && !os.IsNotExist(viewErr) {
		return nil, viewErr
	}
	view := object(manifest["view"])
	custom := len(view) == 0 && viewErr == nil
	if !dataOnly && (len(view) > 0 || custom) && strings.TrimSpace(text(manifest["title"])) == "" {
		return nil, invalid("Renderable Insight requires a title")
	}
	if len(view) > 0 && (!identifier.MatchString(text(view["query"])) || (scriptErr != nil && normalized[text(view["query"])] == nil)) {
		return nil, invalid("Invalid Insight view query")
	}
	for key, value := range (Object{"params": Object{}, "title": "", "color": "slate", "width": 2, "height": 2}) {
		if manifest[key] == nil {
			manifest[key] = value
		}
	}
	manifest["custom"] = custom
	manifest["data"] = Object{"hasScript": scriptErr == nil, "queries": normalized}
	return manifest, nil
}
func (i *insights) inputs(directory string, manifest Object, previous map[string]string) (map[string]string, error) {
	result := map[string]string{}
	for path := range previous {
		result[path] = fileHash(path)
	}
	for _, value := range object(object(manifest["data"])["queries"]) {
		query := object(value)
		if query["type"] == "file" {
			path, err := safeFile(directory, text(query["path"]))
			if err != nil {
				return nil, err
			}
			result[path] = fileHash(path)
		}
	}
	if boolean(object(manifest["data"])["hasScript"]) {
		path, err := safeFile(directory, "data.mjs")
		if err != nil {
			return nil, err
		}
		result[path] = fileHash(path)
	}
	return result, nil
}
func unchanged(inputs map[string]string) bool {
	for path, hash := range inputs {
		if hash == "" || fileHash(path) != hash {
			return false
		}
	}
	return true
}
func (i *insights) Refresh(ctx context.Context) error {
	i.refreshMu.Lock()
	defer i.refreshMu.Unlock()
	locations := i.allLocations()
	entries := []Object{}
	ids := []string{}
	for id := range locations {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	for _, id := range ids {
		if err := ctx.Err(); err != nil {
			return err
		}
		directory := locations[id]
		manifest, err := i.manifest(directory, false)
		if err != nil {
			i.app.logs.write("warn", "newsnext::insights", fmt.Sprintf("Skipping Insight %s: %v", id, err))
			continue
		}
		if !boolean(manifest["custom"]) && len(object(manifest["view"])) == 0 {
			continue
		}
		i.mu.RLock()
		previous := clone(i.dependencies[directory])
		i.mu.RUnlock()
		inputs, err := i.inputs(directory, manifest, previous)
		if err != nil {
			continue
		}
		files := []string{}
		for _, value := range object(object(manifest["data"])["queries"]) {
			q := object(value)
			if q["type"] == "file" {
				files = append(files, text(q["path"]))
			}
		}
		if boolean(object(manifest["data"])["hasScript"]) {
			files = append(files, "data.mjs")
		}
		slices.Sort(files)
		files = slices.Compact(files)
		entry := Object{"id": id, "title": manifest["title"], "color": manifest["color"], "width": manifest["width"], "height": manifest["height"], "minWidth": 2, "minHeight": 1, "params": manifest["params"], "dataRevision": fingerprint("insight-data", []any{manifest["data"], manifest["params"], inputs}), "dataFiles": files, "hasData": len(object(object(manifest["data"])["queries"])) > 0 || boolean(object(manifest["data"])["hasScript"])}
		if boolean(manifest["custom"]) {
			body, err := readBounded(filepath.Join(directory, "index.html"), 16<<20)
			if err != nil {
				continue
			}
			bytes := make([]int, len(body))
			for index, b := range body {
				bytes[index] = int(b)
			}
			entry["viewRevision"] = fingerprint("insight-view", bytes)
			entry["url"] = "/insights/" + id + "/index.html"
		} else {
			entry["viewRevision"] = fingerprint("insight-view", manifest["view"])
			entry["view"] = manifest["view"]
		}
		entries = append(entries, entry)
	}
	i.mu.Lock()
	changed := canonical(i.entries) != canonical(entries)
	i.entries, i.locations = entries, locations
	for directory := range i.dependencies {
		found := false
		for _, active := range locations {
			if directory == active {
				found = true
			}
		}
		if !found {
			delete(i.dependencies, directory)
		}
	}
	i.mu.Unlock()
	if changed {
		i.app.events.publish(Event{Name: "daemon.statusChanged", Payload: Object{}})
	}
	return nil
}
func (i *insights) Entries() []Object { i.mu.RLock(); defer i.mu.RUnlock(); return clone(i.entries) }
func (i *insights) ViewFile(id, name string) (string, error) {
	i.mu.RLock()
	directory := i.locations[id]
	renderable := false
	for _, entry := range i.entries {
		if entry["id"] == id && entry["url"] != nil {
			renderable = true
		}
	}
	i.mu.RUnlock()
	if !renderable {
		return "", os.ErrNotExist
	}
	return safeFile(directory, name)
}
func (i *insights) List() []Object {
	locations := i.allLocations()
	ids := []string{}
	for id := range locations {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	result := []Object{}
	for _, id := range ids {
		manifest, err := i.manifest(locations[id], false)
		entry := Object{"id": id, "directory": locations[id], "valid": err == nil}
		if err != nil {
			entry["error"] = err.Error()
		} else {
			entry["title"] = manifest["title"]
		}
		result = append(result, entry)
	}
	return result
}
func (i *insights) Validate(id string) (any, error) {
	result := []Object{}
	for _, entry := range i.List() {
		if id == "" || entry["id"] == id {
			result = append(result, entry)
		}
	}
	if id != "" && len(result) == 0 {
		return nil, invalid("Unknown Insight")
	}
	for _, entry := range result {
		delete(entry, "directory")
	}

	return result, nil
}
func resolveInsightParams(definitions, overrides Object) (Object, error) {
	result := Object{}
	for name := range overrides {
		if definitions[name] == nil {
			return nil, invalid("Unknown Insight parameter: " + name)
		}
	}
	for name, raw := range definitions {
		definition := object(raw)
		value, exists := overrides[name]
		if !exists {
			value = definition["default"]
		}
		valid := false
		switch definition["type"] {
		case "text", "url":
			_, valid = value.(string)
		case "switch":
			_, valid = value.(bool)
		case "number":
			_, valid = value.(float64)
			if _, ok := value.(int); ok {
				valid = true
			}
			valid = valid && (definition["min"] == nil || number(value) >= number(definition["min"])) && (definition["max"] == nil || number(value) <= number(definition["max"]))
		case "select", "multiselect":
			option := func(v any) bool {
				if _, ok := v.(string); !ok {
					return false
				}
				for _, raw := range array(definition["values"]) {
					if canonical(object(raw)["value"]) == canonical(v) {
						return true
					}
				}
				return false
			}
			if definition["type"] == "select" {
				valid = option(value)
			} else {
				values, ok := value.([]any)
				valid = ok
				for _, v := range values {
					valid = valid && option(v)
				}
			}
		}
		if !valid {
			return nil, invalid("Invalid Insight parameter: " + name)
		}
		result[name] = value
	}
	return result, nil
}

var historyWindow = regexp.MustCompile(`^(\d+)([hd])$`)

func windowMilliseconds(value string) (int64, error) {
	m := historyWindow.FindStringSubmatch(value)
	if m == nil {
		return 0, invalid("Invalid history window")
	}
	n, err := strconv.ParseInt(m[1], 10, 64)
	multiplier := int64(3600000)
	if m[2] == "d" {
		multiplier *= 24
	}
	if err != nil || n > 9007199254740991/multiplier {
		return 0, invalid("History window is too large")
	}
	return n * multiplier, nil
}
func materialize(value any) (Object, error) {
	result := object(value)
	items, ok := result["items"].([]any)
	if !ok || len(items) > 500 {
		return nil, invalid("Insight data must contain at most 500 items")
	}
	wrapped := []any{}
	for _, item := range items {
		wrapped = append(wrapped, Object{"value": item})
	}
	result["items"] = wrapped
	return result, nil
}
func (i *insights) Data(ctx context.Context, id string, cardIDs []string, overrides Object, snapshot bool) (any, error) {
	if !identifier.MatchString(id) {
		return nil, invalid("Invalid Insight ID")
	}
	directory := i.allLocations()[id]
	if directory == "" {
		return nil, invalid("Unknown Insight")
	}
	manifest, err := i.manifest(directory, true)
	if err != nil {
		return nil, err
	}
	params, err := resolveInsightParams(object(manifest["params"]), overrides)
	if err != nil {
		return nil, err
	}
	cardIDs = append([]string{}, cardIDs...)
	slices.Sort(cardIDs)
	cardIDs = slices.Compact(cardIDs)
	data := i.app.workspace.Read().Data
	cards := []scopedCard{}
	for _, id := range cardIDs {
		card, ok := data.LiveCards[id]
		if !ok {
			return nil, invalid("Unknown LiveCard scope")
		}
		cards = append(cards, scopedCard{id, card})
	}
	scopes := map[string][]scopedCard{}
	scopeValues := Object{}
	for name, value := range object(object(manifest["data"])["queries"]) {
		q := object(value)
		if q["type"] == "file" {
			continue
		}
		scopes[name] = cards
		if q["type"] == "search" && (len(stringArray(q["boardIds"])) > 0 || len(stringArray(q["cardIds"])) > 0) {
			scopes[name], err = scopedCards(data, stringArray(q["boardIds"]), stringArray(q["cardIds"]))
			if err != nil {
				return nil, err
			}
		}
		values := []any{}
		for _, card := range scopes[name] {
			values = append(values, cardValue(card.ID, card.Card))
		}
		scopeValues[name] = values
	}
	key := id + ":" + fingerprint("insight-data", []any{manifest["data"], manifest["params"]}) + ":" + fingerprint("insight-scope", []any{scopeValues, cardIDs, params})
	cache, err := i.app.database.GetCache(ctx, "insight-snapshot:", []string{key, key + ":inputs"}, true)
	if err != nil {
		return nil, err
	}
	cached, hasCache := cache[key]
	if snapshot {
		if !hasCache {
			return nil, nil
		}
		return Object{"queries": cached.Value, "errors": []any{}, "refreshedAt": cached.CreatedAt}, nil
	}
	previous := map[string]string{}
	json.Unmarshal(cache[key+":inputs"].Value, &previous)
	inputs, err := i.inputs(directory, manifest, previous)
	if err != nil {
		return nil, err
	}
	if hasCache && (cached.ExpiresAt == nil || *cached.ExpiresAt > now()) && len(cache[key+":inputs"].Value) > 0 && canonical(inputs) == canonical(previous) {
		return Object{"queries": cached.Value, "errors": []any{}, "refreshedAt": cached.CreatedAt}, nil
	}
	result := i.running.DoChan(key+":"+fingerprint("insight-inputs", inputs), func() (any, error) {
		queries := Object{}
		for name, value := range object(object(manifest["data"])["queries"]) {
			q := object(value)
			if q["type"] == "file" {
				path, err := safeFile(directory, text(q["path"]))
				if err != nil {
					return nil, err
				}
				value, err := readJSON(path)
				if err != nil {
					return nil, err
				}
				queries[name], err = materialize(value)
				if err != nil {
					return nil, err
				}
			} else {
				search := clone(q)
				search["descending"] = q["direction"] != "asc"
				search["fullText"] = q["searchIn"] == "fullText"
				if q["type"] == "search" && search["deduplicateBy"] == nil {
					search["deduplicateBy"] = "url"
				}
				if window := text(q["window"]); window != "" {
					duration, err := windowMilliseconds(window)
					if err != nil {
						return nil, err
					}
					search["from"] = max(int64(0), now()-duration)
				}
				queries[name], err = i.app.database.Search(ctx, scopes[name], search)
				if err != nil {
					return nil, err
				}
			}
		}
		output := queries
		if boolean(object(manifest["data"])["hasScript"]) {
			execution, cancel := context.WithTimeout(ctx, 55*time.Second)
			defer cancel()
			entry, err := safeFile(directory, "data.mjs")
			if err != nil {
				return nil, err
			}
			result, err := i.app.engine.Run(execution, "execute", Object{"kind": "insight", "entry": entry, "context": Object{"queries": queries, "params": params, "cardIds": cardIDs, "insightId": id}}, directory, i.app.scriptHost(), i.app.scriptClient, parseXML)
			if err != nil {
				return nil, scriptError(err)
			}
			if err := json.Unmarshal(result.Value, &output); err != nil || output == nil {
				if err != nil {
					return nil, err
				}
				return nil, invalid("Insight output must be an object")
			}
			for path, hash := range result.Dependencies {
				inputs[path] = hash
			}
			for name, value := range output {
				if !identifier.MatchString(name) {
					return nil, invalid("Invalid Insight query name")
				}
				if object(value)["items"] != nil {
					output[name], err = materialize(value)
					if err != nil {
						return nil, err
					}
				}
			}
		}
		if err := validateInsightOutput(manifest, output); err != nil {
			return nil, err
		}
		refreshedAt := now()
		if unchanged(inputs) {
			i.mu.Lock()
			i.dependencies[directory] = clone(inputs)
			i.mu.Unlock()
			i.app.noteDependencies()
			if !i.app.Config.Readonly {
				if err := i.app.database.PutCache(ctx, "insight-snapshot:", map[string]json.RawMessage{key: raw(output), key + ":inputs": raw(inputs)}, 60000, refreshedAt); err != nil {
					return nil, err
				}
			}
		}
		return Object{"queries": output, "errors": []any{}, "refreshedAt": refreshedAt}, nil
	})
	select {
	case result := <-result:
		return result.Val, result.Err
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}
func validateInsightOutput(manifest, output Object) error {
	view := object(manifest["view"])
	if len(view) == 0 {
		return nil
	}
	result := object(output[text(view["query"])])
	if len(result) == 0 {
		return invalid("Insight view result must be an object")
	}
	if view["preset"] == "live-card" && result["items"] != nil {
		items := array(result["items"])
		if len(items) > 500 {
			return invalid("Too many LiveCard items")
		}
		for _, raw := range items {
			item := object(raw)
			if item["value"] != nil {
				item = object(item["value"])
			}
			if strings.TrimSpace(feedText(item["title"])) == "" {
				return invalid("Invalid LiveCard item")
			}
		}
	}
	if view["preset"] == "word-cloud" && result["rows"] != nil {
		label, value := text(view["label"]), text(view["value"])
		if label == "" {
			label = "label"
		}
		if value == "" {
			value = "value"
		}
		for _, raw := range array(result["rows"]) {
			row := object(raw)
			_, ok := row[value].(float64)
			if !ok || number(row[value]) < 0 || row[label] == nil || len(object(row[label])) > 0 {
				return invalid("Invalid word cloud row")
			}
		}
	}
	return nil
}
func (i *insights) Create(id, preset string, force bool) (any, error) {
	if i.app.Config.Readonly {
		return nil, fail("DATABASE_READ_ONLY", "Workspace is read-only")
	}
	if preset == "" {
		preset = "live-card"
	}
	if !identifier.MatchString(id) || !slices.Contains([]string{"live-card", "data-only", "word-cloud", "custom"}, preset) {
		return nil, invalid("Invalid Insight ID or preset")
	}
	manifest := Object{"title": id, "color": "slate"}
	files := map[string][]byte{}
	switch preset {
	case "live-card", "data-only":
		manifest["data"] = Object{"queries": Object{"feed": Object{"type": "latest", "limit": 30}}}
		if preset == "live-card" {
			manifest["view"] = Object{"preset": "live-card", "query": "feed"}
		}
	case "word-cloud":
		manifest["color"] = "teal"
		manifest["view"] = Object{"preset": "word-cloud", "query": "observations"}
	}
	scaffolds := map[string]string{}
	if preset == "word-cloud" {
		scaffolds["data.mjs"] = "word-cloud-data.mjs"
	}
	if preset == "custom" {
		scaffolds["data.mjs"] = "custom-data.mjs"
		scaffolds["index.html"] = "custom-view.html"
	}
	for name, asset := range scaffolds {
		body, err := os.ReadFile(filepath.Join(i.app.Config.Resources, "assets/insight-scaffolds", asset))
		if err != nil {
			return nil, err
		}
		files[name] = body
	}
	body, _ := json.MarshalIndent(manifest, "", "  ")
	files["insight.json"] = append(body, '\n')
	directory := filepath.Join(i.app.Config.Insights, id)
	if err := os.MkdirAll(directory, 0700); err != nil {
		return nil, err
	}
	if !force {
		for name := range files {
			if _, err := os.Lstat(filepath.Join(directory, name)); err == nil {
				return nil, invalid(name + " already exists; use --force to overwrite")
			} else if !os.IsNotExist(err) {
				return nil, err
			}
		}
	}
	names := []string{}
	for name, body := range files {
		flag := os.O_WRONLY | os.O_CREATE | os.O_TRUNC
		if !force {
			flag |= os.O_EXCL
		}
		file, err := os.OpenFile(filepath.Join(directory, name), flag, 0600)
		if err != nil {
			return nil, err
		}
		_, err = file.Write(body)
		closeErr := file.Close()
		if err != nil {
			return nil, err
		}
		if closeErr != nil {
			return nil, closeErr
		}
		names = append(names, name)
	}
	sort.Strings(names)
	if err := i.Refresh(i.app.ctx); err != nil {
		return nil, err
	}
	return Object{"id": id, "directory": directory, "files": names}, nil
}
