package server

import (
	"context"
	"database/sql"
	"strings"
	"sync"
	"time"

	"github.com/MoeForge/moego/json"
	"newsnext/server/internal/script"
)

const feedCacheTTL int64 = 70_000

type loadController struct{ cancel context.CancelFunc }
type sharedLoad struct {
	Load         Load              `json:"load"`
	BrowserUsed  bool              `json:"browserUsed,omitempty"`
	Dependencies map[string]string `json:"dependencies,omitempty"`
}

func (s *Server) invalidateFeedRequests() {
	s.loadMu.Lock()
	s.generation++
	s.loadMu.Unlock()
}

func (s *Server) loadFeed(ctx context.Context, feedID string, requested Object, requestID string, lease *BrowserLease) (Load, error) {
	execution, err := s.resolveLoadExecution(ctx, feedID, requested)
	if err != nil {
		return Load{}, err
	}
	if execution == nil {
		return Load{}, fail("FEED_NOT_FOUND", "Feed is unavailable")
	}
	return s.loadResolvedFeed(ctx, execution, requested, requestID, lease, feedCacheTTL)
}

func (s *Server) loadResolvedFeed(ctx context.Context, execution *feedExecution, requested Object, requestID string, lease *BrowserLease, maxAge int64) (Load, error) {
	feed := execution.feed
	feedID := text(feed["id"])
	if !execution.mayUseBrowser() {
		lease = nil
	} else if lease == nil {
		lease = s.browsers.Capture()
	}
	params, err := normalizeFeedParams(ctx, feed, requested)
	if err != nil {
		return Load{}, err
	}
	s.loadMu.Lock()
	generation := s.generation
	s.loadMu.Unlock()
	cacheIdentity := []any{feedID, feed["version"], execution.revision, params}
	if lease != nil {
		cacheIdentity = append(cacheIdentity, lease.ID, lease.Revision)
	}
	cacheKey := fingerprint("feed-result", append(cacheIdentity, generation))
	cache, err := s.database.GetCache(ctx, "app-feed", []string{cacheKey}, false)
	if err != nil {
		return Load{}, err
	}
	if entry, ok := cache[cacheKey]; ok {
		var cached sharedLoad
		if json.Unmarshal(entry.Value, &cached) == nil && now()-cached.Load.FetchedAt < maxAge && (!cached.BrowserUsed || lease != nil) && (execution.source == nil || len(cached.Dependencies) > 0 && cacheDependenciesMatch(cached.Dependencies, execution.source.Dependencies)) {
			if lease != nil {
				lease.Used.Store(cached.BrowserUsed)
			}
			if cached.BrowserUsed {
				if err := s.browsers.Assert(lease); err != nil {
					return Load{}, err
				}
			}
			cached.Load.FetchProtected = true
			cached.Load.LoadedAt = now()
			return cached.Load, nil
		}
	}
	if requestID != "" {
		var cancel context.CancelFunc
		ctx, cancel = context.WithCancel(ctx)
		defer cancel()
		controller := &loadController{cancel: cancel}
		s.loadMu.Lock()
		s.loadControllers[requestID] = controller
		s.loadMu.Unlock()
		defer func() {
			s.loadMu.Lock()
			if s.loadControllers[requestID] == controller {
				delete(s.loadControllers, requestID)
			}
			s.loadMu.Unlock()
		}()
	}
	shared, err := s.loads.do(ctx, s.ctx, cacheKey, func(ctx context.Context) (sharedLoad, error) {
		ctx, cancel := context.WithTimeout(ctx, 60*time.Second)
		defer cancel()
		load, err := s.executeFeed(ctx, execution, params, lease, nil)
		if err != nil {
			return sharedLoad{}, err
		}
		used := lease != nil && lease.Used.Load()
		if used {
			if err := s.browsers.Assert(lease); err != nil {
				return sharedLoad{}, err
			}
		}
		shared := sharedLoad{Load: load, BrowserUsed: used}
		if execution.source != nil {
			if current := s.catalog.Source(execution.source.ID); current != nil && current.Revision == execution.revision {
				shared.Dependencies = current.Dependencies
			}
		}
		if !s.Config.Readonly {
			if err := s.database.PutCache(ctx, "app-feed", map[string]json.RawMessage{cacheKey: raw(shared)}, feedCacheTTL); err != nil {
				return sharedLoad{}, err
			}
		}
		return shared, nil
	})
	if err != nil {
		return Load{}, err
	}
	if lease != nil {
		lease.Used.Store(shared.BrowserUsed)
	}
	if shared.BrowserUsed {
		if err := s.browsers.Assert(lease); err != nil {
			return Load{}, err
		}
	}
	return shared.Load, nil
}

// Resolve already verified this Source for the current request. Older cache
// entries may include conditional imports outside the current dependency graph.
func cacheDependenciesMatch(cached, verified map[string]string) bool {
	for path, hash := range cached {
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

func (s *Server) executeSourceFeed(ctx context.Context, source *Source, key string, params Object, lease *BrowserLease, traces *fetchDiagnostics) (Load, error) {
	if source == nil {
		return Load{}, fail("FEED_NOT_FOUND", "Feed is unavailable")
	}
	feedID := source.ID + ":" + key
	feed := source.Feeds[feedID]
	if feed == nil {
		return Load{}, fail("FEED_NOT_FOUND", "Feed is unavailable")
	}
	return runSourceLoader(s, ctx, source, key, params, lease, traces, nil, func(output script.Result) (Load, error) {
		changed, evicted := s.catalog.RecordDependencies(source.ID, source.Revision, key, fingerprint("feed-input", params), output.Dependencies)
		if changed {
			s.noteDependencies()
		}
		if evicted {
			s.invalidateFeedRequests()
		}
		for path, hash := range source.Dependencies {
			if fileHash(path) != hash {
				return Load{}, fail("ABORTED", "Source changed while its Feed was loading")
			}
		}
		if lease != nil && lease.Used.Load() {
			if err := s.browsers.Assert(lease); err != nil {
				return Load{}, err
			}
		}
		load, err := finalizeFeedCollection(ctx, output.Collected)
		if err != nil {
			return Load{}, err
		}
		load.Result, err = resolveFeedResult(ctx, feed, feedID, load.Params, load.Result)
		if err != nil {
			return Load{}, err
		}
		return load, nil
	})
}

// runSourceLoader shares network enforcement, credentials and retries across output formats.
func runSourceLoader[T any](s *Server, ctx context.Context, source *Source, key string, params Object, lease *BrowserLease, traces *fetchDiagnostics, widget Object, finish func(script.Result) (T, error)) (result T, resultErr error) {
	feedID := source.ID + ":" + key
	feed := source.Feeds[feedID]
	rules := source.requestNetworks[feedID]
	definitions := array(feed["secrets"])
	secretID := source.SecretID
	if secretID == "" {
		secretID = source.ID
	}
	secrets := map[string]string{}
	var credentialMu sync.Mutex
	var sensitive []string
	defer func() {
		credentialMu.Lock()
		defer credentialMu.Unlock()
		resultErr = redactCredentialError(resultErr, sensitive)
	}()
	readSecrets := func(rejected map[string]string) error {
		if len(definitions) == 0 {
			return nil
		}
		if s.browsers == nil {
			return fail("BROWSER_DISCONNECTED", "Browser is unavailable")
		}
		input := Object{"scope": secretID, "definitions": definitions}
		if len(rejected) > 0 {
			input["rejected"] = rejected
		}
		tabURLs := map[string]string{}
		for _, rule := range rules {
			if rule.Transport == networkExtensionTab {
				tab, err := parseNetworkURL(rule.TabURL)
				if err != nil {
					return err
				}
				origin := networkOrigin(tab)
				if _, exists := tabURLs[origin]; !exists {
					tabURLs[origin] = rule.TabURL
				}
			}
		}
		if len(tabURLs) > 0 {
			input["tabUrls"] = tabURLs
		}
		data, err := s.browsers.Execute(ctx, Object{"name": "browser.secrets", "input": input}, lease, "")
		if err != nil {
			return err
		}
		secrets = make(map[string]string)
		if err := json.Unmarshal(data, &secrets); err != nil {
			return err
		}
		credentialMu.Lock()
		for _, value := range secrets {
			sensitive = append(sensitive, value)
		}
		credentialMu.Unlock()
		for _, value := range definitions {
			definition := object(value)
			if definition["required"] != false && secrets[text(definition["key"])] == "" {
				return &Error{Code: "FEED_LOGIN_REQUIRED", Message: "Sign in to the source website", LoginURL: text(definition["origin"])}
			}
		}
		return nil
	}
	if err := readSecrets(nil); err != nil {
		return result, err
	}
	type tabFailure struct {
		origin string
		status int
	}
	refreshKeys := map[tabFailure][]string{}
	for _, value := range definitions {
		definition := object(value)
		configured := definition["refreshWhen"]
		if configured == nil {
			continue
		}
		address, err := parseNetworkURL(text(definition["origin"]))
		if err != nil {
			continue
		}
		statuses := array(configured)
		if len(statuses) == 0 {
			statuses = []any{configured}
		}
		origin := networkOrigin(address)
		for _, status := range statuses {
			failure := tabFailure{origin: origin, status: int(number(status))}
			refreshKeys[failure] = append(refreshKeys[failure], text(definition["key"]))
		}
	}
	failedKeys := map[string]bool{}
	var onTabHTTPError func(string, int)
	if len(refreshKeys) > 0 {
		onTabHTTPError = func(page string, status int) {
			address, err := parseNetworkURL(page)
			if err != nil {
				return
			}
			credentialMu.Lock()
			defer credentialMu.Unlock()
			for _, key := range refreshKeys[tabFailure{origin: networkOrigin(address), status: status}] {
				failedKeys[key] = true
			}
		}
	}
	host := script.Host{Fetch: s.feedNetworkFetch(feedID, rules, lease, traces, len(definitions) > 0, onTabHTTPError), RSS: parseRSS}
	host.Call = func(ctx context.Context, method string, input json.RawMessage) (any, error) {
		if method != "source.secrets" || len(definitions) == 0 {
			return nil, scriptHostError(invalid("Host call is unavailable in this Feed"))
		}
		var changes struct {
			Updates Object   `json:"updates"`
			Values  []string `json:"values"`
		}
		if err := json.Unmarshal(input, &changes); err != nil {
			return nil, err
		}
		credentialMu.Lock()
		sensitive = append(sensitive, changes.Values...)
		for _, value := range changes.Updates {
			if value, ok := value.(string); ok {
				sensitive = append(sensitive, value)
			}
		}
		credentialMu.Unlock()
		accepted := Object{}
		for _, value := range definitions {
			definition := object(value)
			key := text(definition["key"])
			if definition["cache"] != false {
				if value, ok := changes.Updates[key].(string); ok {
					accepted[key] = value
				}
			}
		}
		if len(accepted) == 0 {
			return nil, nil
		}
		_, err := s.browsers.Execute(ctx, Object{"name": "browser.secrets", "input": Object{"scope": secretID, "definitions": definitions, "updates": accepted}}, lease, "")
		return nil, scriptHostError(err)
	}

	host.SDK = func(ctx context.Context, request Object, yield func(any) error) error {
		if widget != nil && !(request["method"] == "actions.execute" && (request["name"] == "browser.readPage" || request["name"] == "browser.openLogin")) {
			if emptyWidgetSearch(request) {
				return yield(emptyWidgetPage())
			}
			switch request["method"] {
			case "history.query", "history.search", "history.export", "actions.list", "plugins.list", "plugins.actions", "plugins.execute":
			case "actions.execute":
				if !widgetQuery(text(request["name"])) {
					return scriptHostError(fail("FORBIDDEN", "Widgets may only call query Actions"))
				}
			case "cache.getMany", "cache.putMany":
				request["namespace"] = "widget-" + fingerprint("widget-cache", []any{source.ID, request["namespace"]})
			default:
				return scriptHostError(fail("FORBIDDEN", "SDK operation unavailable to Widgets"))
			}

			return scriptHostError(s.SDK(context.WithValue(ctx, browserLeaseKey{}, lease), request, yield))
		}
		if request["method"] != "actions.execute" || request["name"] != "browser.readPage" && request["name"] != "browser.openLogin" {
			return scriptHostError(invalid("SDK operation is unavailable in this Feed"))
		}
		address, err := parseNetworkURL(text(object(request["input"])["url"]))
		if err != nil {
			return scriptHostError(err)
		}
		rule, err := matchFeedNetwork(rules, "GET", address)
		if err != nil {
			return scriptHostError(err)
		}
		if rule == nil || !rule.usesBrowser() {
			return scriptHostError(invalid("Feed has no browser network rule for this URL"))
		}
		return scriptHostError(s.SDK(context.WithValue(ctx, browserLeaseKey{}, lease), request, yield))
	}
	input := Object{"sourceId": source.ID, "feedKey": key, "params": params, "secrets": secrets, "source": source.Definition, "modules": source.Modules}
	directory := source.Directory
	if directory == "" {
		directory = s.Config.Root
	}
	method := "load"
	if widget != nil {
		method = "loadWidget"
		input["context"] = widget["context"]
		input["widgetOutput"] = widget["widgetOutput"]
	}
	output, err := s.engine.Run(ctx, method, input, directory, host, nil)
	rejected := map[string]string{}
	credentialMu.Lock()
	for key := range failedKeys {
		if value := secrets[key]; value != "" {
			rejected[key] = value
		}
	}
	credentialMu.Unlock()
	if object(widget["context"])["liveWidgetId"] == nil && err != nil && len(rejected) > 0 && errorValue(scriptError(err)).Code == "FEED_LOGIN_REQUIRED" {
		if readErr := readSecrets(rejected); readErr != nil {
			return result, readErr
		}
		for key, value := range rejected {
			if secrets[key] == value {
				return result, scriptError(err)
			}
		}
		input["secrets"] = secrets
		output, err = s.engine.Run(ctx, method, input, directory, host, nil)
	}
	if err != nil {
		if lease != nil && lease.Used.Load() {
			if changed := s.browsers.Assert(lease); changed != nil {
				return result, changed
			}
		}
		return result, scriptError(err)
	}
	if !unchanged(output.Dependencies) {
		return result, fail("ABORTED", "Source dependencies changed while loading")
	}
	if widget != nil && lease != nil && lease.Used.Load() {
		if err := s.browsers.Assert(lease); err != nil {
			return result, err
		}
	}
	return finish(output)
}

func (s *Server) readCard(ctx context.Context, cardID string) (Object, error) {
	ids := []string{cardID}
	view, err := s.beginCardRead(ctx, ids)
	if err != nil {
		return nil, err
	}
	defer view.tx.Rollback()
	card, ok := s.workspace.readCard(cardID)
	if !ok {
		return nil, fail("LIVE_CARD_FAILED", "LiveCard is unavailable")
	}
	definition, pending := s.readFeed(card.FeedID)
	entries, err := cardSnapshots(ctx, view.tx, ids, map[string]Card{cardID: card}, false)
	if err != nil {
		return nil, err
	}
	var snapshot *Load
	if saved, ok := entries[cardID]; ok {
		matches, err := matchesCardSnapshot(ctx, card, definition, saved.Result.Feed, saved.Params)
		if err != nil {
			return nil, err
		}
		if matches {
			snapshot = &saved.Load
		}
	}
	retained, err := readonlyCardLoad(ctx, view.retained, cardID, card, definition)
	if err != nil {
		return nil, err
	}
	if retained != nil && (snapshot == nil || retained.LoadedAt >= snapshot.LoadedAt) {
		snapshot = retained
	}
	return cardReadState(ctx, cardID, card, definition, pending, snapshot, view.revision)
}
func (s *Server) loadCard(ctx context.Context, cardID string) (Object, error) {
	_, state, err := s.refreshCard(ctx, cardID)
	return state, err
}

// Collection consumes the execution result directly; HTTP/SSE use its presentation.
func (s *Server) refreshCard(ctx context.Context, cardID string) (Load, Object, error) {
	card, ok := s.workspace.readCard(cardID)
	if !ok {
		return Load{}, nil, fail("LIVE_CARD_FAILED", "LiveCard is unavailable")
	}
	execution, err := s.resolveLoadExecution(ctx, card.FeedID, object(card.Patch["params"]))
	if err != nil {
		return Load{}, nil, err
	}
	if execution == nil {
		state, err := s.readCard(ctx, cardID)
		return Load{}, state, err
	}
	return s.refreshResolvedCard(ctx, cardID, card, execution, feedCacheTTL)
}

func (s *Server) refreshResolvedCard(ctx context.Context, cardID string, card Card, execution *feedExecution, maxAge int64) (Load, Object, error) {
	var lease *BrowserLease
	if execution.mayUseBrowser() {
		lease = s.browsers.Capture()
	}
	load, err := s.loadResolvedFeed(ctx, execution, object(card.Patch["params"]), "", lease, maxAge)
	if err != nil {
		return Load{}, nil, err
	}
	if lease != nil && !execution.requiresBrowser() && !lease.Used.Load() {
		lease = nil
	}
	load, state, err := s.commitCardLoad(ctx, cardID, card, execution, lease, load)
	if err != nil {
		return Load{}, nil, err
	}
	event := Event{Name: "liveCard.changed", Payload: Object{"cardId": cardID, "state": state}}
	event.skipStream, _ = ctx.Value(cardLoadStreamKey{}).(string)
	if lease == nil {
		s.events.publish(event)
	} else if err := s.browsers.PublishCurrent(lease, event); err != nil {
		return Load{}, nil, err
	}
	return load, state, nil
}
func (s *Server) commitCardLoad(ctx context.Context, cardID string, card Card, execution *feedExecution, lease *BrowserLease, load Load) (Load, Object, error) {
	// The history writer serializes competing projections while WAL readers keep
	// using the last committed one. Read-only refreshes publish only to memory.
	s.database.writeMu.Lock()
	defer s.database.writeMu.Unlock()
	checkCard := func(current Card, ok bool) error {
		if !ok || current.HistoryScopeID != card.HistoryScopeID || current.FeedID != card.FeedID || current.CreatedAt != card.CreatedAt || cardInputKey(current) != cardInputKey(card) {
			return fail("ABORTED", "The LiveCard or Feed changed while loading")
		}
		return ctx.Err()
	}
	current, ok := s.workspace.readCard(cardID)
	if err := checkCard(current, ok); err != nil {
		return Load{}, nil, err
	}
	if !execution.current(s.catalog) {
		return Load{}, nil, fail("ABORTED", "The Feed changed while loading")
	}
	// A reused Feed execution can finish after a more recent card load.
	// Select the newest compatible content before issuing a single view revision.
	entries, err := cardSnapshots(ctx, s.database.history, []string{cardID}, map[string]Card{cardID: current}, false)
	if err != nil {
		return Load{}, nil, err
	}
	var previous *Load
	initialized := false
	if saved, ok := entries[cardID]; ok {
		matches, err := matchesCardSnapshot(ctx, current, execution.feed, saved.Result.Feed, saved.Params)
		if err != nil {
			return Load{}, nil, err
		}
		if matches {
			previous = &saved.Load
			initialized = saved.TimelineInitialized
		}
	}
	retained, err := readonlyCardLoad(ctx, s.readonlyCardLoads, cardID, current, execution.feed)
	if err != nil {
		return Load{}, nil, err
	}
	if retained != nil && (previous == nil || retained.LoadedAt > previous.LoadedAt || retained.LoadedAt == previous.LoadedAt && retained.FetchedAt > previous.FetchedAt) {
		previous = retained
		initialized = s.readonlyCardLoads[cardID].TimelineInitialized
	}
	observation := load
	// A cache hit can update LoadedAt without collecting newer data.
	superseded := previous != nil && previous.FetchedAt > load.FetchedAt
	if superseded {
		load = *previous
	}
	// Accumulate display items separately so history retains the actual collection.
	display := mergeTimelineLoad(load, previous)
	kind, err := historyKind(display)
	if err != nil {
		return Load{}, nil, err
	}
	if kind == "timeline" && !initialized {
		display, err = s.database.initializeTimelineLoad(ctx, current.HistoryScopeID, display)
		if err != nil {
			return Load{}, nil, err
		}
	}
	state, err := cardReadState(ctx, cardID, current, clone(execution.feed), false, &display, 0)
	if err != nil {
		return Load{}, nil, err
	}
	snapshot := cardSnapshot{Load: display, TimelineInitialized: kind == "timeline"}
	if s.Config.Readonly {
		if lease != nil && lease.Used.Load() {
			s.browsers.mu.Lock()
			defer s.browsers.mu.Unlock()
			if err := s.browsers.assertLocked(lease); err != nil {
				return Load{}, nil, err
			}
		}
		s.catalog.mu.RLock()
		defer s.catalog.mu.RUnlock()
		if !execution.currentLocked(s.catalog) {
			return Load{}, nil, fail("ABORTED", "The Feed changed while loading")
		}
		s.cardMu.Lock()
		defer s.cardMu.Unlock()
		if s.readonlyCardLoads == nil {
			s.readonlyCardLoads = map[string]cardSnapshot{}
		}
		s.readonlyCardLoads[cardID] = snapshot
		state["revision"] = s.nextCardRevision()
	} else {
		if lease != nil && lease.Used.Load() {
			loadCtx, cancel := context.WithCancel(ctx)
			stop := context.AfterFunc(lease.Context, cancel)
			defer func() { stop(); cancel() }()
			ctx = loadCtx
			if err := s.browsers.Assert(lease); err != nil {
				return Load{}, nil, err
			}
		}
		var projection *cardProjection
		if !superseded {
			projection = &cardProjection{id: cardID, createdAt: current.CreatedAt, value: raw(snapshot)}
		}
		_, changed, err := s.database.retainLocked(ctx, current.HistoryScopeID, observation, projection, func(tx *sql.Tx) error {
			if lease != nil && lease.Used.Load() {
				s.browsers.mu.Lock()
				defer s.browsers.mu.Unlock()
				if err := s.browsers.assertLocked(lease); err != nil {
					return err
				}
			}
			s.workspace.mu.RLock()
			defer s.workspace.mu.RUnlock()
			latest, ok := s.workspace.state.Data.LiveCards[cardID]
			if err := checkCard(latest, ok); err != nil {
				return err
			}
			s.catalog.mu.RLock()
			defer s.catalog.mu.RUnlock()
			if !execution.currentLocked(s.catalog) {
				return fail("ABORTED", "The Feed changed while loading")
			}
			if err := tx.Commit(); err != nil {
				return err
			}
			// COMMIT may checkpoint the WAL. Readers can pin either side of
			// this write while it runs. Every old view precedes this revision.
			s.cardMu.Lock()
			state["revision"] = s.nextCardRevision()
			s.cardMu.Unlock()
			return nil
		})
		if err != nil {
			if lease != nil && lease.Used.Load() {
				if leaseErr := s.browsers.Assert(lease); leaseErr != nil {
					return Load{}, nil, leaseErr
				}
			}
			return Load{}, nil, err
		}
		if projection != nil && changed && s.widgets != nil && s.widgets.scheduler != nil {
			s.widgets.scheduler.dataChanged(cardID)
		}
	}
	return load, state, nil
}
func (s *Server) developerRun(ctx context.Context, input Object) (any, error) {
	ctx, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()
	started := time.Now()
	feedID := text(input["feedId"])
	var execution *feedExecution
	if sourceID := text(input["sourceId"]); sourceID != "" {
		key := feedID
		definition := raw(input["source"])
		output, err := s.engine.Run(ctx, "catalog", Object{"sourceId": sourceID, "source": definition}, s.Config.Root, s.scriptHost(), nil)
		if err != nil {
			return nil, scriptError(err)
		}
		var feeds []Object
		if err := json.Unmarshal(output.Value, &feeds); err != nil {
			return nil, err
		}
		secretID := sourceID
		if !boolean(input["useSourceSecrets"]) {
			secretID = "developer:" + sourceID
		}
		source := &Source{ID: sourceID, SecretID: secretID, Definition: definition, Dependencies: map[string]string{}}
		if err := source.setCatalogFeeds(feeds); err != nil {
			return nil, err
		}
		feedID = sourceID + ":" + key
		execution = &feedExecution{feed: source.Feeds[feedID], source: source, key: key}
	} else {
		var err error
		execution, err = s.resolveLoadExecution(ctx, feedID, object(input["params"]))
		if err != nil {
			return nil, err
		}
	}
	if execution == nil || execution.feed == nil {
		return nil, fail("FEED_NOT_FOUND", "Feed is unavailable")
	}
	params, err := normalizeFeedParams(ctx, execution.feed, object(input["params"]))
	if err != nil {
		return nil, err
	}
	var traces *fetchDiagnostics
	if boolean(input["debug"]) {
		traces = &fetchDiagnostics{}
	}
	var lease *BrowserLease
	if execution.mayUseBrowser() {
		lease = s.browsers.Capture()
	}
	load, err := s.executeFeed(ctx, execution, params, lease, traces)
	if err != nil {
		failure := *errorValue(err)
		if traces != nil {
			failure.Diagnostics = traces.snapshot()
		}
		return nil, &failure
	}
	sourceID, _, _ := strings.Cut(feedID, ":")
	result := Object{"data": load.Result.Items, "execution": Object{"durationMs": time.Since(started).Milliseconds(), "loadedAt": load.LoadedAt, "params": load.Params, "sourceId": sourceID, "feedId": feedID, "feedVersion": load.Result.Feed["version"]}}
	if load.Result.Metadata != nil {
		result["metadata"] = load.Result.Metadata
	}
	if traces != nil {
		result["fetches"] = traces.snapshot()
	}
	return result, nil
}
