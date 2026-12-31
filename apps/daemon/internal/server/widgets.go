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
	"newsnext/server/internal/script"
	"newsnext/server/protocol"
)

var errWidgetNotFound = fail("WIDGET_NOT_FOUND", "Widget not found")

// Published definitions are immutable. A catalog refresh swaps the whole map.
type widgetDefinition struct {
	digest    string
	manifest  Object
	files     []string
	dataFiles []string
}

func (d widgetDefinition) equal(other widgetDefinition) bool {
	return d.digest == other.digest || canonical(d.manifest) == canonical(other.manifest)
}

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
	definitions     map[string]widgetDefinition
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
	def, err := i.readDefinition(directory)
	return def.manifest, err
}

// Regular children are already confined to the installed Widget directory.
// Keep full path resolution for subdirectories and symlinks.
func widgetFile(directory, name string) (string, error) {
	if filepath.IsLocal(name) && !strings.ContainsAny(name, "/\\") && !script.InNodeModules(name) {
		path := filepath.Join(directory, name)
		info, err := os.Lstat(path)
		if err != nil {
			return "", err
		}
		if info.Mode().IsRegular() {
			return path, nil
		}
	}
	return safeFile(directory, name)
}

func (i *widgets) readDefinition(directory string) (widgetDefinition, error) {
	if directory == "" {
		return widgetDefinition{}, errWidgetNotFound
	}
	path, err := widgetFile(directory, "widget.json")
	if os.IsNotExist(err) {
		return widgetDefinition{}, errWidgetNotFound
	}
	if err != nil {
		return widgetDefinition{}, err
	}
	// A call can precede the debounced catalog refresh. Compare exact content
	// even when a save preserves the file size and modification time.
	body, err := readBounded(path, 16<<20)
	if err != nil {
		return widgetDefinition{}, err
	}
	digest := script.ContentDigest(body)
	i.mu.RLock()
	def := i.definitions[filepath.Base(directory)]
	i.mu.RUnlock()
	if def.digest != digest {
		manifest, err := parseWidgetManifest(i.app.ctx, path, body)
		if err != nil {
			return widgetDefinition{}, err
		}
		files, err := widgetManifestFiles(manifest)
		if err != nil {
			return widgetDefinition{}, err
		}
		def = widgetDefinition{digest: digest, manifest: manifest, files: files, dataFiles: widgetDataFiles(manifest)}
	}
	// Referenced files can disappear or become symlinks independently.
	for _, name := range def.files {
		if _, err := widgetFile(directory, name); err != nil {
			return widgetDefinition{}, err
		}
	}
	return def, nil
}

func parseWidgetManifest(ctx context.Context, path string, body []byte) (Object, error) {
	manifest, err := decodeJSONObject(path, body)
	if err != nil {
		return nil, err
	}
	if err := validate("widget", manifest); err != nil {
		return nil, err
	}
	for key, raw := range object(manifest["params"]) {
		param := object(raw)
		if param["type"] == "liveCards" {
			continue
		}
		value, err := validateParamDefinition(ctx, key, param)
		if err != nil {
			return nil, err
		}
		param["default"] = value
	}
	if err := validateWidgetTriggers(object(manifest["on"])); err != nil {
		return nil, err
	}
	if manifest["loader"] != nil && manifest["on"] == nil {
		manifest["on"] = Object{"visible": Object{"interval": "5m"}}
	}
	data := object(manifest["loader"])
	queries := object(data["queries"])
	view := object(manifest["view"])
	for _, key := range []string{"width", "height"} {
		manifest[key] = view[key]
		delete(view, key)
	}
	custom := view["entry"] == "view.js"
	if icon := text(manifest["icon"]); icon != "" {
		manifest["icon"] = strings.TrimPrefix(icon, "./")
	}
	if view["preset"] != nil && view["query"] == nil && data["type"] == "history" && len(queries) == 1 {
		for name := range queries {
			view["query"] = name
		}
	}
	if len(view) > 0 && !custom && (manifest["loader"] == nil || data["type"] == "history" && queries[text(view["query"])] == nil) {
		return nil, invalid("Invalid Widget view query")
	}
	for key, value := range (Object{"params": Object{}, "color": "slate", "width": 2, "height": 2}) {
		if manifest[key] == nil {
			manifest[key] = value
		}
	}
	return manifest, nil
}

// The loader and several Actions can use different exports of the same module.
func widgetManifestFiles(manifest Object) ([]string, error) {
	files := map[string]bool{widgetModule(object(manifest["loader"])["load"]): true}
	for _, ref := range object(manifest["actions"]) {
		files[widgetModule(ref)] = true
	}
	delete(files, "")
	if entry := text(object(manifest["view"])["entry"]); entry != "" {
		for file := range files {
			if file == entry || strings.HasPrefix(file, "assets/") {
				return nil, invalid("Widget backend modules cannot be public view files")
			}
		}
		files[entry] = true
	}
	if icon := text(manifest["icon"]); icon != "" {
		files[icon] = true
	}
	return slices.Sorted(maps.Keys(files)), nil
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

func (i *widgets) inputs(ctx context.Context, directory string, files []string) (map[string]string, error) {
	source, err := i.privateSource(ctx, directory, false)
	if err != nil {
		return nil, err
	}
	result := map[string]string{}
	if source != nil {
		maps.Copy(result, source.Dependencies)
	}
	if len(files) == 0 {
		return result, nil
	}
	// Match the script loader's canonical keys, even under a linked config root.
	root, err := filepath.EvalSymlinks(directory)
	if err != nil {
		return nil, err
	}
	for _, name := range files {
		path, err := widgetFile(root, name)
		if err != nil {
			return nil, err
		}
		if _, ok := result[path]; !ok {
			result[path] = fileHash(path)
		}
	}
	return result, nil
}

// Include earlier dynamic imports in the work key without making them part of
// the Widget's code generation. A changed module can drop those imports.
func widgetDependencies(direct, previous map[string]string) map[string]string {
	var result map[string]string
	for path := range previous {
		if _, ok := direct[path]; ok {
			continue
		}
		if result == nil {
			result = maps.Clone(direct)
		}
		result[path] = fileHash(path)
	}
	if result == nil {
		return direct
	}
	return result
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
	definitions := map[string]widgetDefinition{}
	for _, id := range directories(i.app.Config.Widgets) {
		if err := ctx.Err(); err != nil {
			return err
		}
		directory := filepath.Join(i.app.Config.Widgets, id)
		def, err := i.readDefinition(directory)
		if err != nil {
			i.app.logs.write("warn", "newsnext::widgets", fmt.Sprintf("Skipping Widget %s: %v", id, err))
			continue
		}
		i.mu.RLock()
		// Published dependency maps are replaced as a unit.
		previous := i.dependencies[directory]
		i.mu.RUnlock()
		manifest := def.manifest
		direct, err := i.inputs(ctx, directory, def.dataFiles)
		if err != nil {
			i.app.logs.write("warn", "newsnext::widgets", fmt.Sprintf("Skipping Widget %s: %v", id, err))
			continue
		}
		inputs := widgetDependencies(direct, previous)
		definitions[id] = def
		entry := Object{
			"id": id, "title": manifest["title"], "color": manifest["color"],
			"width": manifest["width"], "height": manifest["height"], "minWidth": 2, "minHeight": 1,
			"params": manifest["params"], "hasData": manifest["loader"] != nil,
			"dataRevision": fingerprint("widget-data", []any{widgetDataIdentity(manifest), inputs}),
		}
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
			if view := manifest["view"]; view != nil {
				entry["view"] = view
			}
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
	if changed || !maps.EqualFunc(i.definitions, definitions, widgetDefinition.equal) {
		i.revision++
	}
	maps.DeleteFunc(i.sources, func(id string, _ *Source) bool {
		return definitions[id].manifest == nil
	})
	i.entries, i.definitions = entries, definitions
	for directory := range i.dependencies {
		if definitions[filepath.Base(directory)].manifest == nil {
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
	definition := i.definitions[id].manifest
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
	def, err := i.readDefinition(directory)
	if err == nil {
		_, err = i.privateSource(i.app.ctx, directory, false)
	}
	if err == nil {
		// Inspection checks paths without reading and hashing whole query files.
		for _, name := range def.dataFiles {
			if _, err = widgetFile(directory, name); err != nil {
				break
			}
		}
	}
	if err == nil {
		err = i.validateLoader(directory, def.manifest)
	}
	entry := Object{"id": id, "directory": directory, "valid": err == nil}
	if err != nil {
		entry["error"] = err.Error()
	} else {
		entry["title"] = def.manifest["title"]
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
			return nil, errWidgetNotFound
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

type widgetItemKind int

const (
	widgetFileItems widgetItemKind = iota
	widgetLiveCardItems
	widgetPageLimit = 500
)

// File inputs only need an envelope. News shown by the host also needs a
// normalized NewsItem, and only a LiveCard collection needs positions.
func prepareWidgetItems(ctx context.Context, page Object, kind widgetItemKind) error {
	items, ok := page["items"].([]any)
	if !ok || len(items) > widgetPageLimit {
		return invalid(fmt.Sprintf("Widget items must be an array with at most %d entries", widgetPageLimit))
	}
	if kind != widgetFileItems {
		if err := initializeContracts(); err != nil {
			return err
		}
	}
	ordered := true
	var previous float64
	var feed, card string
	for index, raw := range items {
		if err := ctx.Err(); err != nil {
			return err
		}
		row := object(raw)
		value, wrapped := row["value"]
		item := row
		if wrapped {
			item = object(value)
		}
		if _, nested := item["value"]; nested || len(item) == 0 {
			return invalid(fmt.Sprintf("Widget items[%d] must contain one item value", index))
		}
		if !wrapped {
			row = Object{"value": item}
			items[index] = row
		}
		if kind == widgetFileItems {
			continue
		}
		item, err := prepareNewsItem(item)
		if err != nil {
			return invalid(feedOutputError(fmt.Sprintf("items[%d].value", index), item, err).Error())
		}
		row["value"] = item
		for _, key := range []string{"feedId", "cardId"} {
			if _, ok := row[key].(string); !ok {
				delete(row, key)
			}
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
	value           Object
	snapshot        CacheEntry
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
			value := jsonValue(card.Card)
			value["cardId"] = card.ID
			values = append(values, value)
		}
		scopeValues[name] = values
	}
	scope := []any{scopeValues, cardIDs, params, connectionID}
	key := id + ":" + fingerprint("widget-data", widgetDataIdentity(manifest)) + ":" + fingerprint("widget-scope", scope)
	return key, scopes, nil
}

func (i *widgets) widgetQueries(ctx context.Context, directory string, loader Object, scopes map[string][]scopedCard, out newsOutput) (Object, error) {
	queries := Object{}
	for name, value := range object(loader["queries"]) {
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
			// File envelopes belong to the query, independent of the selected view.
			if err := prepareWidgetItems(ctx, value, widgetFileItems); err != nil {
				return nil, err
			}
			queries[name] = value
		} else {
			search := maps.Clone(q)
			if search["limit"] == nil {
				search["limit"] = 80
			}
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
			page, err := i.app.database.searchItems(ctx, scopes[name], search, out.searchFilters(scopes[name]), nil)
			if err != nil {
				return nil, err
			}
			queries[name] = page
		}
	}
	return queries, nil
}

type widgetDataRequest struct {
	// A saved placement supplies the definition, Board scope and overrides together.
	liveWidgetID string
	scheduled    *widgetTarget
	widgetID     string
	cardIDs      []string
	params       Object
	snapshot     bool
	debug        *widgetDebug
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
			return nil, errLiveWidgetNotFound
		}
		connectionID = placement.BrowserConnectionID
		// Frame SDK calls supply explicit inputs but inherit the hosting placement's extension.
		if id == "" {
			boardID, _ = nextLayer.locate(workspace, instance)
			if boardID == "" {
				return nil, errLiveWidgetNotFound
			}
			id, params = placement.WidgetID, object(placement.Patch["params"])
		}
	}
	directory := i.directory(id)
	debug := request.debug
	if debug != nil && filepath.IsAbs(id) {
		debug.preview = true
		var err error
		directory, err = widgetPreviewDirectory(id)
		if err != nil {
			return nil, err
		}
		id = widgetDirectoryID(directory)
	}
	def, err := i.readDefinition(directory)
	if err != nil {
		return nil, err
	}
	manifest := def.manifest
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
	loader := object(manifest["loader"])
	var lease *BrowserLease
	if !request.snapshot && loader["type"] == "custom" {
		lease = i.app.browsers.Capture(connectionID)
	}
	load := func(ctx context.Context) (any, script.Result, error) {
		queries, err := i.widgetQueries(ctx, directory, loader, scopes, out)
		if err != nil {
			return nil, script.Result{}, err
		}
		if loader["type"] != "custom" {
			return queries, script.Result{Value: raw(queries)}, nil
		}
		ctx, cancel := context.WithTimeout(ctx, 55*time.Second)
		defer cancel()
		scope := Object{"queries": out.project(queries), "widgetId": id, "event": Object{"name": trigger}}
		result, err := i.loadWidget(ctx, directory, manifest, params, scope, lease, debug)
		if err != nil {
			return nil, script.Result{}, err
		}
		var data any
		err = json.Unmarshal(result.Value, &data)
		return data, result, err
	}
	if debug != nil {
		data, _, err := load(ctx)
		if err != nil {
			return nil, debug.traces.failure(err)
		}
		return Object{
			"data": out.project(data), "fetches": debug.traces.snapshot(),
			"execution": Object{
				"widgetId": id, "params": params, "cardIds": cardIDs,
				"durationMs": time.Since(debug.started).Milliseconds(), "loadedAt": now(),
			},
		}, nil
	}
	cache, err := i.app.database.GetCache(ctx, "widget-snapshot:", []string{key, key + ":inputs", key + ":failure", key + ":scope"}, true)
	if err != nil {
		return nil, err
	}
	cached, hasCache := cache[key]
	var previousScope widgetCacheScope
	json.Unmarshal(cache[key+":scope"].Value, &previousScope)
	view := object(manifest["view"])
	project := func(snapshot CacheEntry, refreshed bool) (Object, error) {
		var data any
		if err := json.Unmarshal(snapshot.Value, &data); err != nil {
			return nil, err
		}
		if err := prepareWidgetOutput(ctx, view, data); err != nil {
			return nil, err
		}
		return out.widget(view, data, refreshed, snapshot.CreatedAt), nil
	}
	failed := string(cache[key+":failure"].Value) == "true"
	readSnapshot := func() (Object, error) {
		if previousScope.BrowserRevision != "" {
			i.noteBrowserUse(id)
		}
		result, err := project(cached, false)
		if err == nil && failed {
			result["refreshError"] = "WIDGET_REFRESH_FAILED"
		}
		return result, err
	}
	if request.snapshot {
		// A background error must not replace a good snapshot or expose script diagnostics.
		if !hasCache {
			if failed {
				return nil, fail("WIDGET_REFRESH_FAILED", "Background Widget refresh failed")
			}
			return nil, nil
		}
		return readSnapshot()
	}
	currentSession := previousScope.BrowserRevision == "" || (lease != nil && previousScope.BrowserRevision == lease.Revision && i.app.browsers.Assert(lease) == nil)
	previous := map[string]string{}
	json.Unmarshal(cache[key+":inputs"].Value, &previous)
	direct, err := i.inputs(ctx, directory, def.dataFiles)
	if err != nil {
		return nil, err
	}
	current := widgetDependencies(direct, previous)
	if trigger == "visible" && object(manifest["on"])["visible"] == nil {
		return nil, invalid("Widget does not enable visible refresh")
	}
	reuseFor := int64(60000)
	if value := text(object(object(manifest["on"])["visible"])["interval"]); value != "" {
		duration, _ := widgetInterval(value)
		reuseFor = min(reuseFor, duration.Milliseconds())
	}
	if trigger == "visible" && hasCache && previousScope.BlockKey == rules.key && currentSession && !failed && now()-cached.CreatedAt < reuseFor && (cached.ExpiresAt == nil || *cached.ExpiresAt > now()) && len(cache[key+":inputs"].Value) > 0 && maps.Equal(current, previous) {
		return readSnapshot()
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
	evaluate := func(ctx context.Context, shared *widgetExecution) (Object, error) {
		// A code change starts a fresh graph; unchanged code may select another
		// dynamic branch through params, secrets, network data or time.
		generation := fingerprint("widget-input-generation", []any{widgetDataIdentity(manifest), direct})
		keepBranches := dependenciesMatch(previous, current)
		inputs := direct
		if keepBranches {
			inputs = current
		}
		data, result, err := load(ctx)
		if err != nil {
			return nil, err
		}
		loaded, encoded := result.Dependencies, result.Value
		refreshedAt := now()
		if err := prepareWidgetOutput(ctx, view, data); err != nil {
			return nil, err
		}
		shared.snapshot = CacheEntry{Value: encoded, CreatedAt: refreshedAt}
		payload := out.widget(view, data, true, refreshedAt)
		// Check loaded modules at publication and reuse those hashes for
		// inputs that also contributed to the shared work key.
		if err := checkLoaderDependencies(loaded); err != nil {
			return nil, err
		}
		if dependenciesMatch(inputs, loaded) {
			if loaded != nil {
				maps.Copy(loaded, inputs)
				inputs = loaded
			}
			i.mu.Lock()
			if i.inputGeneration[directory] != generation {
				i.inputGraphs[directory] = nil
				i.inputOrder[directory] = nil
				i.inputGeneration[directory] = generation
			}
			graphs := i.inputGraphs[directory]
			if !keepBranches {
				graphs = maps.Clone(graphs)
				delete(graphs, key)
			}
			i.inputGraphs[directory], i.inputOrder[directory], _ = recordDependencyGraph(graphs, i.inputOrder[directory], key, inputs)
			i.dependencies[directory] = combineDependencyGraphs(nil, i.inputGraphs[directory])
			i.mu.Unlock()
			i.app.noteDependencies()
			if !i.app.Config.Readonly {
				scope := widgetCacheScope{BlockKey: rules.key, CardIDs: cardIDs, Params: params, ObservedThrough: shared.observedThrough, BrowserConnectionID: connectionID}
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
		shared := &widgetExecution{}
		if tracksChanges {
			revision, err := i.cardChangeRevision(ctx)
			if err != nil {
				return nil, err
			}
			shared.observedThrough = revision
		}
		var err error
		shared.value, err = evaluate(ctx, shared)
		return shared, err
	}
	var requiredThrough int64
	if tracksChanges && trigger == "data_changed" {
		requiredThrough, err = i.cardChangeRevision(ctx)
		if err != nil {
			return nil, err
		}
	}
	workKey := key + ":" + fingerprint("widget-inputs", current) + ":" + rules.key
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
	// Views share a loader and its raw snapshot. A concurrent edit can select
	// another page, which needs its own normalization, positions and filtering.
	query, live := result.value["liveCardQuery"].(string)
	if live != (view["preset"] == "live-card") || query != text(view["query"]) {
		return project(result.snapshot, true)
	}
	return result.value, nil
}

func prepareWidgetOutput(ctx context.Context, view Object, data any) error {
	if view["preset"] != "live-card" {
		return nil
	}
	result, _ := data.(Object)
	if name := text(view["query"]); name != "" {
		result = object(result[name])
	}
	if len(result) == 0 {
		return invalid("Widget view result must be an object")
	}
	return prepareWidgetItems(ctx, result, widgetLiveCardItems)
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
