package server

import (
	"context"
	"fmt"
	"maps"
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
	"newsnext/server/protocol"
)

type widgets struct {
	app             *Server
	mu              sync.RWMutex
	refreshMu       sync.Mutex
	entries         []Object
	dependencies    map[string]map[string]string
	inputGraphs     map[string]map[string]map[string]string
	inputOrder      map[string][]string
	inputGeneration map[string]string
	running         sharedWork[*widgetExecution]
	definitions     map[string]Object
	sources         map[string]*Source
	scheduler       *widgetScheduler
	revision        uint64
	targetMu        sync.Mutex
	targetsCache    []widgetTarget
	targetsReady    bool
	targetsState    uint64
	targetsFiles    uint64
}

func newWidgets(app *Server) *widgets {
	return &widgets{
		app:             app,
		entries:         []Object{},
		sources:         map[string]*Source{},
		dependencies:    map[string]map[string]string{},
		inputGraphs:     map[string]map[string]map[string]string{},
		inputOrder:      map[string][]string{},
		inputGeneration: map[string]string{},
	}
}

// Single-Widget operations must follow the same rules as directory discovery.
func (i *widgets) directory(id string) string {
	if !validPackageID(id) {
		return ""
	}
	path := filepath.Join(i.app.Config.Widgets, id)
	if info, err := os.Lstat(path); err != nil || !info.IsDir() {
		return ""
	}
	return path
}

func (i *widgets) manifest(directory string) (Object, error) {
	if directory == "" {
		return nil, invalid("Unknown Widget")
	}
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
	if manifest["loader"] != nil && manifest["on"] == nil {
		manifest["on"] = Object{"visible": Object{"interval": "5m"}}
	}
	data := object(manifest["loader"])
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
	view := object(manifest["view"])
	for _, key := range []string{"width", "height"} {
		manifest[key] = view[key]
		delete(view, key)
	}
	custom := view["entry"] == "view.js"
	if icon := text(manifest["icon"]); icon != "" {
		icon = strings.TrimPrefix(icon, "./")
		if _, err := safeFile(directory, icon); err != nil {
			return nil, err
		}
		manifest["icon"] = icon
	}
	if view["preset"] != nil && view["query"] == nil && data["type"] == "history" && len(normalized) == 1 {
		for name := range normalized {
			view["query"] = name
		}
	}
	if len(view) > 0 && !custom && (manifest["loader"] == nil || data["type"] == "history" && normalized[text(view["query"])] == nil) {
		return nil, invalid("Invalid Widget view query")
	}
	for key, value := range (Object{"params": Object{}, "color": "slate", "width": 2, "height": 2}) {
		if manifest[key] == nil {
			manifest[key] = value
		}
	}
	if len(normalized) > 0 {
		data["queries"] = normalized
	}
	return manifest, checkWidgetFiles(directory, manifest)
}
func checkWidgetFiles(directory string, manifest Object) error {
	entry := text(object(manifest["view"])["entry"])
	if entry != "" {
		if _, err := safeFile(directory, entry); err != nil {
			return err
		}
	}
	checkBackend := func(ref any) error {
		file := widgetModule(ref)
		if file == "" {
			return nil
		}
		if entry != "" && (file == entry || strings.HasPrefix(file, "assets/")) {
			return invalid("Widget backend modules cannot be public view files")
		}
		_, err := safeFile(directory, file)
		return err
	}
	for _, ref := range object(manifest["actions"]) {
		if err := checkBackend(ref); err != nil {
			return err
		}
	}
	return checkBackend(object(manifest["loader"])["load"])
}
func widgetDataFiles(manifest Object) []string {
	loader := object(manifest["loader"])
	files := []string{}
	if module := widgetModule(loader["load"]); module != "" {
		files = append(files, module)
	}
	for _, value := range object(loader["queries"]) {
		if query := object(value); query["type"] == "file" {
			files = append(files, text(query["path"]))
		}
	}
	slices.Sort(files)
	return slices.Compact(files)
}

func (i *widgets) inputs(ctx context.Context, directory string, files []string, previous map[string]string) (map[string]string, error) {
	source, err := i.privateSource(ctx, directory)
	if err != nil {
		return nil, err
	}
	result := map[string]string{}
	if source != nil {
		maps.Copy(result, source.Dependencies)
	}
	for _, name := range files {
		path, err := safeFile(directory, name)
		if err != nil {
			return nil, err
		}
		result[path] = fileHash(path)
	}
	for path := range previous {
		if _, ok := result[path]; !ok {
			result[path] = fileHash(path)
		}
	}
	return result, nil
}

// Public helpers and styles can change independently of the entry module.
// Use metadata so a catalog refresh never reads the contents of large assets.
func widgetViewAssets(directory string) []any {
	var files []any
	root := filepath.Join(directory, "assets")
	_ = filepath.WalkDir(root, func(path string, entry os.DirEntry, err error) error {
		if err == nil && entry.Type().IsRegular() {
			if info, err := entry.Info(); err == nil {
				files = append(files, []any{strings.TrimPrefix(path, root), info.ModTime().UnixNano(), info.Size()})
			}
		}
		return nil
	})
	return files
}

func (i *widgets) Refresh(ctx context.Context) error {
	i.refreshMu.Lock()
	defer i.refreshMu.Unlock()
	entries := []Object{}
	definitions := map[string]Object{}
	for _, id := range directories(i.app.Config.Widgets) {
		if err := ctx.Err(); err != nil {
			return err
		}
		directory := filepath.Join(i.app.Config.Widgets, id)
		manifest, err := i.manifest(directory)
		if err != nil {
			i.app.logs.write("warn", "newsnext::widgets", fmt.Sprintf("Skipping Widget %s: %v", id, err))
			continue
		}
		i.mu.RLock()
		// Published dependency maps are replaced as a unit.
		previous := i.dependencies[directory]
		i.mu.RUnlock()
		files := widgetDataFiles(manifest)
		inputs, err := i.inputs(ctx, directory, files, previous)
		if err != nil {
			i.app.logs.write("warn", "newsnext::widgets", fmt.Sprintf("Skipping Widget %s: %v", id, err))
			continue
		}
		definitions[id] = clone(manifest)
		entry := Object{"hasView": len(object(manifest["view"])) > 0, "id": id, "title": manifest["title"], "color": manifest["color"], "width": manifest["width"], "height": manifest["height"], "minWidth": 2, "minHeight": 1, "params": manifest["params"], "dataRevision": fingerprint("widget-data", []any{widgetDataIdentity(manifest), inputs}), "dataFiles": files, "hasData": manifest["loader"] != nil}
		if manifest["on"] != nil {
			entry["on"] = manifest["on"]
		}
		if widgetUsesBoard(manifest) {
			entry["usesBoard"] = true
		}
		for _, route := range array(manifest["network"]) {
			rule := feedNetworkRule{Transport: text(object(route)["transport"])}
			if rule.usesBrowser() {
				entry["usesBrowser"] = true
				break
			}
		}
		if icon := text(manifest["icon"]); icon != "" {
			entry["icon"] = "/widgets/" + id + "/" + icon
		}
		if viewFile := text(object(manifest["view"])["entry"]); viewFile != "" {
			body, err := readBounded(filepath.Join(directory, viewFile), 16<<20)
			if err != nil {
				continue
			}
			entry["viewRevision"] = fingerprint("widget-view", []any{manifest["view"], body, widgetViewAssets(directory)})
			entry["url"] = "/widgets/" + id + "/index.html"
		} else {
			entry["viewRevision"] = fingerprint("widget-view", manifest["view"])
			entry["view"] = manifest["view"]
		}
		entries = append(entries, entry)
	}
	i.mu.Lock()
	// Nested Feeds and Plugins can require an extension without a Widget network rule.
	// Keep observed usage only while the same loader and dependencies are installed.
	browserRevisions := map[string]string{}
	for _, prior := range i.entries {
		if prior["usesBrowser"] == true {
			browserRevisions[text(prior["id"])] = text(prior["dataRevision"])
		}
	}
	for _, entry := range entries {
		if browserRevisions[text(entry["id"])] == entry["dataRevision"] {
			entry["usesBrowser"] = true
		}
	}
	changed := canonical(i.entries) != canonical(entries)
	if changed || canonical(i.definitions) != canonical(definitions) {
		i.revision++
	}
	maps.DeleteFunc(i.sources, func(id string, _ *Source) bool {
		return definitions[id] == nil
	})
	i.entries, i.definitions = entries, definitions
	for directory := range i.dependencies {
		if definitions[filepath.Base(directory)] == nil {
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
func (i *widgets) noteBrowserUse(id string) {
	i.mu.Lock()
	defer i.mu.Unlock()
	for _, entry := range i.entries {
		if entry["id"] != id {
			continue
		}
		if entry["usesBrowser"] != true {
			entry["usesBrowser"] = true
			i.app.events.publish(Event{Name: "daemon.statusChanged", Payload: Object{}})
		}
		return
	}
}

func (i *widgets) Entries() []Object { i.mu.RLock(); defer i.mu.RUnlock(); return clone(i.entries) }
func (i *widgets) ViewFile(id, name string) (string, error) {
	i.mu.RLock()
	definition := i.definitions[id]
	entry := text(object(definition["view"])["entry"])
	icon := text(definition["icon"])
	i.mu.RUnlock()
	if definition == nil || name == "" {
		return "", os.ErrNotExist
	}
	// Module views use a host-owned document. Never serve a local HTML file in its place.
	if entry == "view.js" && name == "index.html" {
		return safeFile(i.app.Config.WebDirectory, "widgets/element.html")
	}
	// The Widget directory also contains private manifests and backend code.
	asset := entry != "" && strings.HasPrefix(name, "assets/")
	if name != entry && name != icon && !asset {
		return "", os.ErrNotExist
	}
	directory := i.directory(id)
	if directory == "" {
		return "", os.ErrNotExist
	}
	path, err := safeFile(directory, name)
	if err != nil {
		return "", err
	}
	root, err := filepath.EvalSymlinks(directory)
	if err != nil || path != filepath.Join(root, name) {
		return "", os.ErrNotExist
	}
	return path, nil
}
func (i *widgets) inspect(id, directory string) Object {
	manifest, err := i.manifest(directory)
	if err == nil {
		_, err = i.privateSource(i.app.ctx, directory)
	}
	if err == nil {
		err = i.validateLoader(directory, manifest)
	}
	entry := Object{"id": id, "directory": directory, "valid": err == nil}
	if err != nil {
		entry["error"] = err.Error()
	} else {
		entry["title"] = manifest["title"]
	}
	return entry
}
func (i *widgets) List() []Object {
	result := []Object{}
	for _, id := range directories(i.app.Config.Widgets) {
		result = append(result, i.inspect(id, filepath.Join(i.app.Config.Widgets, id)))
	}
	return result
}
func (i *widgets) Validate(id string) ([]Object, error) {
	var result []Object
	if id == "" {
		result = i.List()
	} else {
		directory := i.directory(id)
		if directory == "" {
			return nil, invalid("Unknown Widget")
		}
		result = []Object{i.inspect(id, directory)}
	}
	for _, entry := range result {
		delete(entry, "directory")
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

// File queries and LiveCard pages accept both bare news and single envelopes.
// Only a displayed collection has an order to preserve or assign.
func prepareWidgetItems(page Object, liveCard bool) error {
	items, ok := page["items"].([]any)
	if !ok || len(items) > 500 {
		return invalid("Widget data must contain at most 500 items")
	}
	ordered := true
	var previous float64
	var feed, card string
	for index, raw := range items {
		row := object(raw)
		item := newsValue(row)
		if _, nested := item["value"]; nested || len(item) == 0 {
			return invalid("Widget item envelope must contain one item value")
		}
		if _, wrapped := row["value"]; !wrapped {
			row = Object{"value": item}
			items[index] = row
		}
		if !liveCard {
			continue
		}
		if strings.TrimSpace(feedText(item["title"])) == "" || item["position"] != nil {
			return invalid("Invalid LiveCard item")
		}
		// A single forwarded slice keeps its gaps. New or reordered rows
		// and mixed collections establish a new order for the whole page.
		position := number(row["position"])
		if position <= previous || position > 9007199254740991 || position != float64(int64(position)) ||
			index > 0 && (text(row["feedId"]) != feed || text(row["cardId"]) != card) {
			ordered = false
		}
		previous, feed, card = position, text(row["feedId"]), text(row["cardId"])
	}
	if !ordered {
		for i, row := range items {
			object(row)["position"] = i + 1
		}
	}
	return nil
}

type widgetCacheScope struct {
	BlockKey            string   `json:"blockKey,omitempty"`
	BrowserConnectionID string   `json:"browserConnectionId,omitempty"`
	BrowserRevision     string   `json:"browserRevision,omitempty"`
	ObservedThrough     int64    `json:"observedThrough,omitempty"`
	CardIDs             []string `json:"cardIds"`
	Params              Object   `json:"params"`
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

func widgetCacheKey(data ApplicationData, id, connectionID string, manifest Object, cardIDs []string, params Object) (string, map[string][]scopedCard, error) {
	cards := []scopedCard{}
	for _, id := range cardIDs {
		card, ok := data.LiveCards[id]
		if !ok {
			return "", nil, invalid("Unknown LiveCard scope")
		}
		cards = append(cards, scopedCard{id, card})
	}
	// Scheduled and cached inputs can outlive a card outside the History scope.
	for name, raw := range object(manifest["params"]) {
		if name == "cards" || object(raw)["type"] != "liveCards" {
			continue
		}
		for _, id := range stringArray(params[name]) {
			if _, ok := data.LiveCards[id]; !ok {
				return "", nil, invalid("Unknown LiveCard scope")
			}
		}
	}
	scopes := map[string][]scopedCard{}
	scopeValues := Object{}
	for name, value := range object(object(manifest["loader"])["queries"]) {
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
	scope := []any{scopeValues, cardIDs, params, connectionID}
	key := id + ":" + fingerprint("widget-data", widgetDataIdentity(manifest)) + ":" + fingerprint("widget-scope", scope)
	return key, scopes, nil
}

type widgetDataRequest struct {
	// A saved placement supplies the definition, Board scope and overrides together.
	liveWidgetID string
	scheduled    *widgetTarget
	widgetID     string
	cardIDs      []string
	params       Object
	snapshot     bool
	trigger      string
}

func (i *widgets) execute(ctx context.Context, request widgetDataRequest) (any, error) {
	workspace, rules := i.app.workspace.widgetScope()
	id, cardIDs, params := request.widgetID, request.cardIDs, request.params
	var boardID, connectionID string
	if target := request.scheduled; target != nil {
		id, connectionID = target.id, target.connectionID
		cardIDs, params = target.cards, target.params
	} else if instance := request.liveWidgetID; instance != "" {
		placement, ok := workspace.LiveWidgets[instance]
		if !ok || id != "" && placement.WidgetID != id {
			return nil, invalid("Widget is unavailable")
		}
		connectionID = placement.BrowserConnectionID
		// Frame SDK calls supply explicit inputs but inherit the hosting placement's extension.
		if id == "" {
			boardID, _ = nextLayer.locate(workspace, instance)
			if boardID == "" {
				return nil, invalid("Widget is unavailable")
			}
			id, params = placement.WidgetID, object(placement.Patch["params"])
		}
	}
	directory := i.directory(id)
	manifest, err := i.manifest(directory)
	if err != nil {
		return nil, err
	}
	trigger := request.trigger
	if trigger == "" {
		trigger = "manual"
	}
	if manifest["loader"] == nil {
		if request.snapshot {
			return nil, nil
		}
		return nil, invalid("Widget has no data pipeline")
	}
	if request.scheduled == nil {
		var available map[string]Card
		if boardID != "" {
			cardIDs = widgetCards(manifest, workspace.Boards[boardID])
			available = workspace.LiveCards
		}
		cardIDs, params, err = resolveWidgetInputs(ctx, manifest, params, cardIDs, available)
		if err != nil {
			return nil, err
		}
	}
	key, scopes, err := widgetCacheKey(workspace, id, connectionID, manifest, cardIDs, params)
	if err != nil {
		return nil, err
	}
	out, err := i.app.newsOutput(ctx, rules, workspace)
	if err != nil {
		return nil, err
	}
	cache, err := i.app.database.GetCache(ctx, "widget-snapshot:", []string{key, key + ":inputs", key + ":failure", key + ":scope"}, true)
	if err != nil {
		return nil, err
	}
	cached, hasCache := cache[key]
	var previousScope widgetCacheScope
	json.Unmarshal(cache[key+":scope"].Value, &previousScope)
	view := object(manifest["view"])
	readSnapshot := func(errors []any) (any, error) {
		if previousScope.BrowserRevision != "" {
			i.noteBrowserUse(id)
		}
		var data any
		if err := json.Unmarshal(cached.Value, &data); err != nil {
			return nil, err
		}
		if err := prepareWidgetOutput(view, data); err != nil {
			return nil, err
		}
		return out.widget(view, data, errors, cached.CreatedAt), nil
	}
	failed := string(cache[key+":failure"].Value) == "true"
	if request.snapshot {
		// A background error must not replace a good snapshot or expose script diagnostics.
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
		return readSnapshot(errors)
	}
	var lease *BrowserLease
	if object(manifest["loader"])["type"] == "custom" {
		lease = i.app.browsers.Capture(connectionID)
	}
	currentSession := previousScope.BrowserRevision == "" || (lease != nil && previousScope.BrowserRevision == lease.Revision && i.app.browsers.Assert(lease) == nil)
	previous := map[string]string{}
	json.Unmarshal(cache[key+":inputs"].Value, &previous)
	files := widgetDataFiles(manifest)
	inputs, err := i.inputs(ctx, directory, files, previous)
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
	if trigger == "visible" && hasCache && previousScope.BlockKey == rules.key && currentSession && !failed && now()-cached.CreatedAt < reuseFor && (cached.ExpiresAt == nil || *cached.ExpiresAt > now()) && len(cache[key+":inputs"].Value) > 0 && maps.Equal(inputs, previous) {
		return readSnapshot([]any{})
	}
	// Different rule sets run independently but share the offline cache. An
	// older loader must not overwrite the result of a more recent rule change.
	save := func(ctx context.Context, entries map[string]json.RawMessage, ttl int64, createdAt ...int64) error {
		w := i.app.workspace
		w.mu.RLock()
		defer w.mu.RUnlock()
		if w.rules.key != rules.key {
			return fail("ABORTED", "Block rules changed during Widget refresh")
		}
		return i.app.database.PutCache(ctx, "widget-snapshot:", entries, ttl, createdAt...)
	}
	notify := func() {
		i.app.events.publish(Event{Name: "widget.changed", Payload: Object{"widgetId": id, "inputKey": widgetInputKey(cardIDs, params, connectionID)}})
	}
	evaluate := func(ctx context.Context, observedThrough int64) (any, error) {
		// A code change starts a fresh graph; unchanged code may select another
		// dynamic branch through params, secrets, network data or time.
		inputs, err := i.inputs(ctx, directory, files, nil)
		if err != nil {
			return nil, err
		}
		generation := fingerprint("widget-input-generation", []any{widgetDataIdentity(manifest), inputs})
		keepBranches := unchanged(previous)
		if keepBranches {
			maps.Copy(inputs, previous)
		}
		queries := Object{}
		for name, value := range object(object(manifest["loader"])["queries"]) {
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
				if err := prepareWidgetItems(value, false); err != nil {
					return nil, err
				}
				queries[name] = value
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
				queries[name], err = i.app.database.search(ctx, scopes[name], search, out.searchFilters(scopes[name]))
				if err != nil {
					return nil, err
				}
			}
		}
		var data any = queries
		var encoded json.RawMessage
		loader := object(manifest["loader"])
		if loader["type"] == "custom" {
			queries = object(out.project(queries))
			execution, cancel := context.WithTimeout(ctx, 55*time.Second)
			defer cancel()
			result, err := i.loadWidget(execution, directory, manifest, params, Object{"queries": queries, "widgetId": id, "event": Object{"name": trigger}}, lease)
			if err != nil {
				return nil, err
			}
			maps.Copy(inputs, result.Dependencies)
			encoded = result.Value
			data = nil
			if err := json.Unmarshal(encoded, &data); err != nil {
				return nil, err
			}
		}
		refreshedAt := now()
		if err := prepareWidgetOutput(view, data); err != nil {
			return nil, err
		}
		payload := out.widget(view, data, []any{}, refreshedAt)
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
				if encoded == nil {
					encoded = raw(data)
				}
				scope := widgetCacheScope{BlockKey: rules.key, CardIDs: cardIDs, Params: params, ObservedThrough: observedThrough, BrowserConnectionID: connectionID}
				if lease != nil && lease.Used.Load() {
					if err := i.app.browsers.Assert(lease); err != nil {
						return nil, err
					}
					scope.BrowserRevision = lease.Revision
				}
				entries := map[string]json.RawMessage{
					key: encoded, key + ":inputs": raw(inputs),
					key + ":scope": raw(scope),
				}
				if failed {
					entries[key+":failure"] = raw(false)
				}
				if err := save(ctx, entries, 60000, refreshedAt); err != nil {
					return nil, err
				}
				notify()
			}
		}
		return payload, nil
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
	workKey := key + ":" + fingerprint("widget-inputs", inputs) + ":" + rules.key
	if lease != nil {
		workKey += ":" + lease.Revision
	}
	result, err := i.running.do(ctx, i.app.ctx, workKey, run)
	if result != nil && result.observedThrough < requiredThrough {
		// The joined run started before the change. Once it finishes, any new
		// run on the same key samples its revision after this notification.
		result, err = i.running.do(ctx, i.app.ctx, workKey, run)
	}
	if i.app.newsRules().key != rules.key {
		return nil, fail("ABORTED", "Block rules changed during Widget refresh")
	}
	if err != nil {
		if (trigger == "schedule" || trigger == "data_changed") && ctx.Err() == nil && !i.app.Config.Readonly {
			if saveErr := save(ctx, map[string]json.RawMessage{key + ":failure": raw(true)}, 0); saveErr != nil {
				i.app.logs.write("warn", "newsnext::widgets", fmt.Sprintf("Widget %s refresh status: %v", id, saveErr))
			} else {
				notify()
			}
		}
		return nil, err
	}
	if request.liveWidgetID != "" {
		if err := i.app.workspace.checkWidgetBrowser(request.liveWidgetID, id, connectionID); err != nil {
			return nil, err
		}
	}
	return result.value, nil
}

func prepareWidgetOutput(view Object, data any) error {
	if view["preset"] != "live-card" {
		return nil
	}
	result := object(data)
	if name := text(view["query"]); name != "" {
		result = object(result[name])
	}
	if len(result) == 0 {
		return invalid("Widget view result must be an object")
	}
	return prepareWidgetItems(result, true)
}

func (i *widgets) Create(id, preset string, force bool) (any, error) {
	if i.app.Config.Readonly {
		return nil, fail("DATABASE_READ_ONLY", "Workspace is read-only")
	}
	if preset == "" {
		preset = "live-card"
	}
	if !validPackageID(id) || !slices.Contains(protocol.WidgetCreatePresets(), preset) {
		return nil, invalid("Invalid Widget ID or preset")
	}
	manifest := Object{"title": id, "color": "slate"}
	files := map[string][]byte{}
	scaffolds := map[string]string{}
	switch preset {
	case "live-card", "data-only":
		manifest["loader"] = Object{"type": "history", "queries": Object{"feed": Object{"type": "latest", "limit": 30}}}
		if preset == "live-card" {
			manifest["view"] = Object{"preset": "live-card", "query": "feed"}
		} else {
			manifest["on"] = Object{}
		}
	case "custom", "view-only":
		manifest["view"] = Object{"entry": "view.js"}
		if preset == "custom" {
			scaffolds["view.js"] = "custom-view.js"
			scaffolds["data.js"] = "custom-data.js"
		} else {
			scaffolds["view.js"] = "view-only.js"
		}
	}
	if scaffolds["data.js"] != "" {
		manifest["loader"] = Object{"type": "custom", "load": "./data.js#load"}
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
