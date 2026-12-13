package server

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/MoeForge/moego/json"
	"github.com/MoeForge/moego/regexp"
)

type widgets struct {
	app             *Server
	mu              sync.RWMutex
	refreshMu       sync.Mutex
	entries         []Object
	locations       map[string]string
	dependencies    map[string]map[string]string
	inputGraphs     map[string]map[string]map[string]string
	inputOrder      map[string][]string
	inputGeneration map[string]string
	running         sharedWork[*widgetExecution]
	definitions     map[string]Object
	scheduler       *widgetScheduler
	revision        uint64
	targetMu        sync.Mutex
	targetsCache    []widgetTarget
	targetsReady    bool
	targetsState    uint64
	targetsFiles    uint64
}

func newWidgets(app *Server) *widgets {
	return &widgets{app: app, entries: []Object{}, locations: map[string]string{}, dependencies: map[string]map[string]string{}, inputGraphs: map[string]map[string]map[string]string{}, inputOrder: map[string][]string{}, inputGeneration: map[string]string{}}
}
func (i *widgets) allLocations() map[string]string {
	result := map[string]string{}
	for _, plugin := range i.app.catalog.Plugins() {
		for _, id := range directories(filepath.Join(plugin.Directory, "widgets")) {
			result[id] = filepath.Join(plugin.Directory, "widgets", id)
		}
	}
	for _, id := range directories(i.app.Config.Widgets) {
		result[id] = filepath.Join(i.app.Config.Widgets, id)
	}
	return result
}
func (i *widgets) manifest(directory string) (Object, error) {
	path, err := safeFile(directory, "widget.json")
	if err != nil {
		return nil, err
	}
	manifest, err := readJSON(path)
	if err != nil {
		return nil, err
	}
	if err := validate("widget", manifest); err != nil {
		return nil, err
	}
	if err := validateWidgetTriggers(object(manifest["on"])); err != nil {
		return nil, err
	}
	if manifest["data"] != nil && manifest["on"] == nil {
		manifest["on"] = Object{"visible": Object{"interval": "5m"}, "manual": Object{}}
	}
	data := object(manifest["data"])
	queries := object(data["queries"])
	normalized := Object{}
	for name, value := range queries {
		if !identifier.MatchString(name) {
			return nil, invalid("Invalid Widget query name")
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
	run := text(data["run"])
	if run != "" {
		if _, err := safeFile(directory, run); err != nil {
			return nil, err
		}
	}
	view := object(manifest["view"])
	custom := text(view["entry"]) != ""
	if custom {
		if _, err := safeFile(directory, text(view["entry"])); err != nil {
			return nil, err
		}
	}
	if manifest["data"] != nil && run == "" && len(normalized) == 0 {
		return nil, invalid("Widget data requires queries or run")
	}
	if len(view) > 0 && !custom && (!identifier.MatchString(text(view["query"])) || (run == "" && normalized[text(view["query"])] == nil)) {
		return nil, invalid("Invalid Widget view query")
	}
	for key, value := range (Object{"params": Object{}, "color": "slate", "width": 2, "height": 2}) {
		if manifest[key] == nil {
			manifest[key] = value
		}
	}
	if manifest["data"] != nil {
		manifest["data"] = Object{"run": run, "queries": normalized}
	}
	return manifest, nil
}
func (i *widgets) inputs(directory string, manifest Object, previous map[string]string) (map[string]string, error) {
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
	if text(object(manifest["data"])["run"]) != "" {
		path, err := safeFile(directory, text(object(manifest["data"])["run"]))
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
func (i *widgets) Refresh(ctx context.Context) error {
	i.refreshMu.Lock()
	defer i.refreshMu.Unlock()
	locations := i.allLocations()
	entries := []Object{}
	definitions := map[string]Object{}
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
		manifest, err := i.manifest(directory)
		if err != nil {
			i.app.logs.write("warn", "newsnext::widgets", fmt.Sprintf("Skipping Widget %s: %v", id, err))
			continue
		}
		definitions[id] = clone(manifest)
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
		if text(object(manifest["data"])["run"]) != "" {
			files = append(files, text(object(manifest["data"])["run"]))
		}
		slices.Sort(files)
		files = slices.Compact(files)
		entry := Object{"hasView": len(object(manifest["view"])) > 0, "id": id, "title": manifest["title"], "color": manifest["color"], "width": manifest["width"], "height": manifest["height"], "minWidth": 2, "minHeight": 1, "params": manifest["params"], "dataRevision": fingerprint("widget-data", []any{manifest["data"], manifest["params"], inputs}), "dataFiles": files, "hasData": manifest["data"] != nil}
		if manifest["on"] != nil {
			entry["on"] = manifest["on"]
		}
		if text(object(manifest["view"])["entry"]) != "" {
			body, err := readBounded(filepath.Join(directory, text(object(manifest["view"])["entry"])), 16<<20)
			if err != nil {
				continue
			}
			entry["viewRevision"] = fingerprint("widget-view", []any{manifest["view"], body})
			entry["url"] = "/widgets/" + id + "/" + text(object(manifest["view"])["entry"])
		} else {
			entry["viewRevision"] = fingerprint("widget-view", manifest["view"])
			entry["view"] = manifest["view"]
		}
		entries = append(entries, entry)
	}
	i.mu.Lock()
	changed := canonical(i.entries) != canonical(entries)
	if changed || canonical(i.definitions) != canonical(definitions) {
		i.revision++
	}
	i.entries, i.locations, i.definitions = entries, locations, definitions
	for directory := range i.dependencies {
		found := false
		for _, active := range locations {
			if directory == active {
				found = true
			}
		}
		if !found {
			delete(i.dependencies, directory)
			delete(i.inputGraphs, directory)
			delete(i.inputOrder, directory)
			delete(i.inputGeneration, directory)
		}
	}
	i.mu.Unlock()
	if changed {
		i.app.events.publish(Event{Name: "daemon.statusChanged", Payload: Object{}})
	}
	return nil
}
func (i *widgets) Entries() []Object { i.mu.RLock(); defer i.mu.RUnlock(); return clone(i.entries) }
func (i *widgets) ViewFile(id, name string) (string, error) {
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
func (i *widgets) List() []Object {
	locations := i.allLocations()
	ids := []string{}
	for id := range locations {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	result := []Object{}
	for _, id := range ids {
		manifest, err := i.manifest(locations[id])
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
func (i *widgets) Validate(id string) (any, error) {
	result := []Object{}
	for _, entry := range i.List() {
		if id == "" || entry["id"] == id {
			result = append(result, entry)
		}
	}
	if id != "" && len(result) == 0 {
		return nil, invalid("Unknown Widget")
	}
	for _, entry := range result {
		delete(entry, "directory")
	}

	return result, nil
}
func resolveWidgetParams(definitions, overrides Object) (Object, error) {
	result := Object{}
	for name := range overrides {
		if definitions[name] == nil {
			return nil, invalid("Unknown Widget parameter: " + name)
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
			return nil, invalid("Invalid Widget parameter: " + name)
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
func materializeWidgetItems(value any) (Object, error) {
	result := object(value)
	items, ok := result["items"].([]any)
	if !ok || len(items) > 500 {
		return nil, invalid("Widget data must contain at most 500 items")
	}
	wrapped := []any{}
	for _, item := range items {
		entry := object(item)
		if value, exists := entry["value"]; exists {
			itemValue := object(value)
			if _, nested := itemValue["value"]; nested || len(itemValue) == 0 {
				return nil, invalid("Widget item envelope must contain one item value")
			}
			wrapped = append(wrapped, entry)
		} else {
			wrapped = append(wrapped, Object{"value": item})
		}
	}
	result["items"] = wrapped
	return result, nil
}

type widgetCacheScope struct {
	ObservedThrough int64    `json:"observedThrough,omitempty"`
	CardIDs         []string `json:"cardIds"`
	Params          Object   `json:"params"`
}

type widgetExecution struct {
	value           any
	observedThrough int64
}

func (i *widgets) cardChangeRevision(ctx context.Context) (int64, error) {
	var revision int64
	err := i.app.database.history.QueryRowContext(ctx, "SELECT COALESCE((SELECT seq FROM sqlite_sequence WHERE name='card_snapshots'),0)").Scan(&revision)
	return revision, err
}

func widgetCacheKey(data ApplicationData, id string, manifest Object, cardIDs []string, params Object) (string, map[string][]scopedCard, error) {
	cardIDs = append([]string{}, cardIDs...)
	slices.Sort(cardIDs)
	cardIDs = slices.Compact(cardIDs)
	cards := []scopedCard{}
	for _, id := range cardIDs {
		card, ok := data.LiveCards[id]
		if !ok {
			return "", nil, invalid("Unknown LiveCard scope")
		}
		cards = append(cards, scopedCard{id, card})
	}
	scopes := map[string][]scopedCard{}
	scopeValues := Object{}
	for name, value := range object(object(manifest["data"])["queries"]) {
		query := object(value)
		if query["type"] == "file" {
			continue
		}
		scopes[name] = cards
		if query["type"] == "search" && (len(stringArray(query["boardIds"])) > 0 || len(stringArray(query["cardIds"])) > 0) {
			var err error
			scopes[name], err = scopedCards(data, stringArray(query["boardIds"]), stringArray(query["cardIds"]))
			if err != nil {
				return "", nil, err
			}
		}
		values := []any{}
		for _, card := range scopes[name] {
			values = append(values, cardValue(card.ID, card.Card))
		}
		scopeValues[name] = values
	}
	key := id + ":" + fingerprint("widget-data", []any{manifest["data"], manifest["params"]}) + ":" + fingerprint("widget-scope", []any{scopeValues, cardIDs, params})
	return key, scopes, nil
}
func (i *widgets) execute(ctx context.Context, id string, cardIDs []string, overrides Object, snapshot bool, trigger string) (any, error) {
	if !identifier.MatchString(id) {
		return nil, invalid("Invalid Widget ID")
	}
	directory := i.allLocations()[id]
	if directory == "" {
		return nil, invalid("Unknown Widget")
	}
	manifest, err := i.manifest(directory)
	if err != nil {
		return nil, err
	}
	if manifest["data"] == nil {
		if snapshot {
			return nil, nil
		}
		return nil, invalid("Widget has no data pipeline")
	}
	params, err := resolveWidgetParams(object(manifest["params"]), overrides)
	if err != nil {
		return nil, err
	}
	cardIDs = append([]string{}, cardIDs...)
	slices.Sort(cardIDs)
	cardIDs = slices.Compact(cardIDs)
	key, scopes, err := widgetCacheKey(i.app.workspace.readData(), id, manifest, cardIDs, params)
	if err != nil {
		return nil, err
	}
	cache, err := i.app.database.GetCache(ctx, "widget-snapshot:", []string{key, key + ":inputs", key + ":failure"}, true)
	if err != nil {
		return nil, err
	}
	cached, hasCache := cache[key]
	failed := string(cache[key+":failure"].Value) == "true"
	if snapshot {
		// A background error must not replace a good snapshot or expose plugin diagnostics.
		if !hasCache {
			if failed {
				return nil, fail("WIDGET_REFRESH_FAILED", "Background Widget refresh failed")
			}
			return nil, nil
		}
		errors := []any{}
		if failed {
			errors = append(errors, "WIDGET_REFRESH_FAILED")
		}
		return Object{"queries": cached.Value, "errors": errors, "refreshedAt": cached.CreatedAt}, nil
	}
	previous := map[string]string{}
	json.Unmarshal(cache[key+":inputs"].Value, &previous)
	inputs, err := i.inputs(directory, manifest, previous)
	if err != nil {
		return nil, err
	}
	if trigger == "visible" && object(manifest["on"])["visible"] == nil {
		return nil, invalid("Widget does not enable visible refresh")
	}
	reuseFor := int64(60000)
	if value := text(object(object(manifest["on"])["visible"])["interval"]); value != "" {
		duration, _ := widgetInterval(value)
		reuseFor = min(reuseFor, duration.Milliseconds())
	}
	if trigger == "visible" && hasCache && !failed && now()-cached.CreatedAt < reuseFor && (cached.ExpiresAt == nil || *cached.ExpiresAt > now()) && len(cache[key+":inputs"].Value) > 0 && canonical(inputs) == canonical(previous) {
		return Object{"queries": cached.Value, "errors": []any{}, "refreshedAt": cached.CreatedAt}, nil
	}
	evaluate := func(ctx context.Context, observedThrough int64) (any, error) {
		// A code change starts a fresh graph; unchanged code may select another
		// dynamic branch through params, secrets, network data or time.
		inputs, err := i.inputs(directory, manifest, nil)
		if err != nil {
			return nil, err
		}
		generation := fingerprint("widget-input-generation", []any{manifest["data"], manifest["params"], inputs})
		keepBranches := unchanged(previous)
		if keepBranches {
			for path, hash := range previous {
				inputs[path] = hash
			}
		}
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
				queries[name], err = materializeWidgetItems(value)
				if err != nil {
					return nil, err
				}
			} else {
				search := clone(q)
				search["descending"] = q["direction"] != "asc"
				search["fullText"] = q["searchIn"] == "fullText"
				if q["type"] == "search" && search["deduplicateBy"] == nil {
					search["deduplicateBy"] = "identity"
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
		if text(object(manifest["data"])["run"]) != "" {
			execution, cancel := context.WithTimeout(ctx, 55*time.Second)
			defer cancel()
			entry, err := safeFile(directory, text(object(manifest["data"])["run"]))
			if err != nil {
				return nil, err
			}
			result, err := i.app.engine.Run(execution, "execute", Object{"kind": "widget", "entry": entry, "context": Object{"queries": queries, "params": params, "cardIds": cardIDs, "widgetId": id, "event": Object{"name": trigger}}}, directory, i.app.scriptHost(), i.app.httpClient)
			if err != nil {
				return nil, scriptError(err)
			}
			// Unmarshal reuses non-nil maps. Only the returned queries belong in the snapshot.
			output = nil
			if err := json.Unmarshal(result.Value, &output); err != nil || output == nil {
				if err != nil {
					return nil, err
				}
				return nil, invalid("Widget output must be an object")
			}
			for path, hash := range result.Dependencies {
				inputs[path] = hash
			}
			for name, value := range output {
				if !identifier.MatchString(name) {
					return nil, invalid("Invalid Widget query name")
				}
				if object(value)["items"] != nil {
					output[name], err = materializeWidgetItems(value)
					if err != nil {
						return nil, err
					}
				}
			}
		}
		if err := validateWidgetOutput(manifest, output); err != nil {
			return nil, err
		}
		refreshedAt := now()
		if unchanged(inputs) {
			i.mu.Lock()
			if i.inputGeneration[directory] != generation {
				i.inputGraphs[directory] = nil
				i.inputOrder[directory] = nil
				i.inputGeneration[directory] = generation
			}
			graphs := i.inputGraphs[directory]
			if !keepBranches {
				graphs = clone(graphs)
				delete(graphs, key)
			}
			i.inputGraphs[directory], i.inputOrder[directory], _ = recordDependencyGraph(graphs, i.inputOrder[directory], key, inputs)
			i.dependencies[directory] = combineDependencyGraphs(nil, i.inputGraphs[directory])
			i.mu.Unlock()
			i.app.noteDependencies()
			if !i.app.Config.Readonly {
				entries := map[string]json.RawMessage{
					key: raw(output), key + ":inputs": raw(inputs),
					key + ":scope": raw(widgetCacheScope{CardIDs: cardIDs, Params: params, ObservedThrough: observedThrough}),
				}
				if failed {
					entries[key+":failure"] = raw(false)
				}
				if err := i.app.database.PutCache(ctx, "widget-snapshot:", entries, 60000, refreshedAt); err != nil {
					return nil, err
				}
			}
		}
		i.app.events.publish(Event{Name: "widget.changed", Payload: Object{"widgetId": id}})
		return Object{"queries": output, "errors": []any{}, "refreshedAt": refreshedAt}, nil
	}
	tracksChanges := object(manifest["on"])["data_changed"] != nil && !i.app.Config.Readonly
	run := func(ctx context.Context) (*widgetExecution, error) {
		var observedThrough int64
		if tracksChanges {
			revision, err := i.cardChangeRevision(ctx)
			if err != nil {
				return nil, err
			}
			observedThrough = revision
		}
		value, err := evaluate(ctx, observedThrough)
		return &widgetExecution{value, observedThrough}, err
	}
	var requiredThrough int64
	if tracksChanges && trigger == "data_changed" {
		requiredThrough, err = i.cardChangeRevision(ctx)
		if err != nil {
			return nil, err
		}
	}
	workKey := key + ":" + fingerprint("widget-inputs", inputs)
	result, err := i.running.do(ctx, i.app.ctx, workKey, run)
	if result != nil && result.observedThrough < requiredThrough {
		// The joined run started before the change. Once it finishes, any new
		// run on the same key samples its revision after this notification.
		result, err = i.running.do(ctx, i.app.ctx, workKey, run)
	}
	if err != nil {
		if (trigger == "schedule" || trigger == "data_changed") && ctx.Err() == nil && !i.app.Config.Readonly {
			if saveErr := i.app.database.PutCache(ctx, "widget-snapshot:", map[string]json.RawMessage{key + ":failure": raw(true)}, 0); saveErr != nil {
				i.app.logs.write("warn", "newsnext::widgets", fmt.Sprintf("Widget %s refresh status: %v", id, saveErr))
			} else {
				i.app.events.publish(Event{Name: "widget.changed", Payload: Object{"widgetId": id}})
			}
		}
		return nil, err
	}
	return result.value, nil
}
func validateWidgetOutput(manifest, output Object) error {
	view := object(manifest["view"])
	if len(view) == 0 || view["entry"] != nil {
		return nil
	}
	result := object(output[text(view["query"])])
	if len(result) == 0 {
		return invalid("Widget view result must be an object")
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
func (i *widgets) Create(id, preset string, force bool) (any, error) {
	if i.app.Config.Readonly {
		return nil, fail("DATABASE_READ_ONLY", "Workspace is read-only")
	}
	if preset == "" {
		preset = "live-card"
	}
	if !identifier.MatchString(id) || !slices.Contains([]string{"live-card", "data-only", "word-cloud", "custom", "view-only"}, preset) {
		return nil, invalid("Invalid Widget ID or preset")
	}
	manifest := Object{"title": id, "color": "slate"}
	files := map[string][]byte{}
	switch preset {
	case "live-card", "data-only":
		manifest["data"] = Object{"queries": Object{"feed": Object{"type": "latest", "limit": 30}}}
		if preset == "live-card" {
			manifest["view"] = Object{"preset": "live-card", "query": "feed"}
		}
	case "view-only":
		manifest["view"] = Object{"entry": "index.html"}
	case "word-cloud":
		manifest["color"] = "teal"
		manifest["view"] = Object{"preset": "word-cloud", "query": "observations"}
	}
	scaffolds := map[string]string{}
	if preset == "word-cloud" {
		scaffolds["data.mjs"] = "word-cloud-data.mjs"
	}
	if preset == "custom" || preset == "view-only" {
		manifest["view"] = Object{"entry": "index.html"}
		scaffolds["index.html"] = "custom-view.html"
		if preset == "view-only" {
			scaffolds["index.html"] = "view-only.html"
		}
	}
	if preset == "custom" {
		scaffolds["data.mjs"] = "custom-data.mjs"
	}
	if scaffolds["data.mjs"] != "" {
		manifest["data"] = Object{"run": "data.mjs"}
	}
	if manifest["data"] != nil {
		manifest["on"] = Object{"visible": Object{"interval": "5m"}, "manual": Object{}}
		if preset == "data-only" {
			manifest["on"] = Object{"manual": Object{}}
		}
	}
	for name, asset := range scaffolds {
		body, err := os.ReadFile(filepath.Join(i.app.Config.Resources, "assets/widget-scaffolds", asset))
		if err != nil {
			return nil, err
		}
		files[name] = body
	}
	body, _ := json.MarshalIndent(manifest, "", "  ")
	files["widget.json"] = append(body, '\n')
	directory := filepath.Join(i.app.Config.Widgets, id)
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
