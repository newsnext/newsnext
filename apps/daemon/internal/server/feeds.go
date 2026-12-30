package server

import (
	"context"
	"database/sql"
	"maps"
	"strings"
	"sync"
	"time"

	"github.com/MoeForge/moego/json"
	"newsnext/server/internal/requestpolicy"
	"newsnext/server/internal/script"
)

const feedCacheTTL int64 = 70_000

// A shared load may have both foreground and automatic callers. Only the
// collector schedules a future attempt, and all callers see the original error.
type deferredLoadError struct {
	error
	retryAt int64
}

func (e *deferredLoadError) Unwrap() error { return e.error }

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

func (s *Server) runFeedLoad(ctx context.Context, input Object) (*feedLoadResponse, error) {
	feedID, params := text(input["feedId"]), object(input["params"])
	if scope, ok := ctx.Value(widgetFeedsKey{}).(*widgetFeeds); ok {
		return s.outputFeed(s.loadWidgetFeed(ctx, scope, feedID, params))
	}
	var lease *BrowserLease
	if id := text(input["browserConnectionId"]); id != "" {
		lease = s.browsers.Capture(id)
	}
	return s.outputFeed(s.loadFeed(ctx, feedID, params, text(input["requestId"]), lease))
}

// Loaders and cache readers validate item values before selection. Sorting
// and filtering only change the order and membership of the response.
func (s *Server) outputFeed(load Load, err error) (*feedLoadResponse, error) {
	if err != nil {
		return nil, err
	}
	if err := validateFeedFields(load); err != nil {
		return nil, err
	}
	collection, err := load.collection(true)
	if err != nil {
		return nil, err
	}
	s.newsRules().forFeed(load.Result).project(collection)
	return &feedLoadResponse{
		FetchProtected: load.FetchProtected,
		FetchedAt:      load.FetchedAt,
		LoadedAt:       load.LoadedAt,
		Params:         load.Params,
		Result: feedLoadResult{
			feedCollection:  *collection,
			Feed:            load.Result.Feed,
			Metadata:        load.Result.Metadata,
			DefaultedFields: load.Result.DefaultedFields,
		},
	}, nil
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
	load, err := s.loadSharedFeed(ctx, execution, requested, requestID, lease, maxAge)
	if err == nil && execution.feed["id"] == rssFeedID {
		return s.resolveRSS(ctx, "daemon", load, nil)
	}
	return load, err
}

// Cards resolve RSS under the history writer lock, after selecting the last
// compatible snapshot. Other callers resolve it on return from this cache.
func (s *Server) loadSharedFeed(ctx context.Context, execution *feedExecution, requested Object, requestID string, lease *BrowserLease, maxAge int64) (Load, error) {
	feed := execution.feed
	feedID := text(feed["id"])
	if !execution.mayUseBrowser() {
		lease = nil
	} else if lease == nil {
		lease = s.browsers.Capture("")
	}
	params, err := normalizeFeedParams(ctx, feed, requested)
	if err != nil {
		return Load{}, err
	}
	s.loadMu.Lock()
	generation := s.generation
	s.loadMu.Unlock()
	var requestParams any = params
	if feedID == rssFeedID {
		requestParams = params["url"]
	}
	cacheIdentity := []any{feedID, feed["version"], execution.revision, requestParams}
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
		// Widget dependency graphs and read-only timelines retain parts of
		// a load beyond this call. Keep those independent of the cache buffer.
		decode := json.UnmarshalNoCopy
		if s.Config.Readonly || ctx.Value(widgetFeedsKey{}) != nil {
			decode = json.Unmarshal
		}
		if decode(entry.Value, &cached) == nil && now()-cached.Load.FetchedAt < maxAge && (!cached.BrowserUsed || lease != nil) && (execution.source == nil || len(cached.Dependencies) > 0 && dependenciesMatch(cached.Dependencies, execution.source.Dependencies)) {
			if err := validateStoredItems(ctx, cached.Load.Result.Items); err != nil {
				return Load{}, err
			}
			if lease != nil {
				lease.Used.Store(cached.BrowserUsed)
			}
			if cached.BrowserUsed {
				if err := s.browsers.Assert(lease); err != nil {
					return Load{}, err
				}
			}
			recordWidgetDependencies(ctx, cached.Dependencies)
			cached.Load.Params = params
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
		ctx, retryAfter := requestpolicy.TrackRetryAfter(ctx)
		load, err := s.executeFeed(ctx, execution, params, lease, nil)
		if err != nil {
			if at := retryAfter.Deadline(); at.After(time.Now()) {
				err = &deferredLoadError{error: err, retryAt: at.UnixMilli()}
			}
			return sharedLoad{}, err
		}
		used := lease != nil && lease.Used.Load()
		if used {
			if err := s.browsers.Assert(lease); err != nil {
				return sharedLoad{}, err
			}
		}
		shared := sharedLoad{Load: load, BrowserUsed: used, Dependencies: execution.privateDependencies}
		if execution.source != nil && execution.privateDependencies == nil {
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
	recordWidgetDependencies(ctx, shared.Dependencies)
	shared.Load.Params = params
	return shared.Load, nil
}

func (s *Server) executeFeed(ctx context.Context, execution *feedExecution, params Object, lease *BrowserLease, traces *fetchDiagnostics) (Load, error) {
	if execution == nil {
		return Load{}, fail("FEED_NOT_FOUND", "Feed is unavailable")
	}
	if execution.source == nil {
		return s.executeBuiltinRSS(ctx, params, execution.rssRule, lease, traces)
	}
	source, key := execution.source, execution.key
	return runSourceLoader(s, ctx, execution, params, lease, traces, nil, func(output script.Result) (Load, error) {
		if err := checkLoaderDependencies(output.Dependencies); err != nil {
			return Load{}, err
		}
		if execution.privateDependencies != nil {
			maps.Copy(execution.privateDependencies, output.Dependencies)
		} else if len(output.Dependencies) > 0 {
			changed, evicted := s.catalog.RecordDependencies(source.ID, source.Revision, key, fingerprint("feed-input", params), output.Dependencies)
			if changed {
				s.noteDependencies()
			}
			if evicted {
				s.invalidateFeedRequests()
			}
		}
		if !source.unchanged() {
			return Load{}, fail("ABORTED", "Source changed while its Feed was loading")
		}
		if lease != nil && lease.Used.Load() {
			if err := s.browsers.Assert(lease); err != nil {
				return Load{}, err
			}
		}
		return finalizeFeedCollection(ctx, execution.feed, params, output.Data)
	})
}

func checkLoaderDependencies(dependencies map[string]string) error {
	if !unchanged(dependencies) {
		return fail("ABORTED", "Source dependencies changed while loading")
	}
	return nil
}

// Each caller checks the loaded dependencies before publishing its result.
func runSourceLoader[T any](s *Server, ctx context.Context, execution *feedExecution, params Object, lease *BrowserLease, traces *fetchDiagnostics, widget Object, finish func(script.Result) (T, error)) (result T, resultErr error) {
	source, plan := execution.source, execution.plan
	feedID := source.ID + ":" + execution.key
	feed, rules := execution.feed, plan.network
	definitions := array(feed["secrets"])
	commands := loaderCommands{rules: array(feed["exec"]), paths: &s.commandPaths}
	complete := func(output script.Result, err error) (T, error) {
		if (err != nil || widget != nil) && lease != nil && lease.Used.Load() {
			if changed := s.browsers.Assert(lease); changed != nil {
				return result, changed
			}
		}
		if err != nil {
			return result, scriptError(err)
		}
		return finish(output)
	}
	// Native inputs without credentials need only the permission-checked transports.
	if plan.open != nil && len(definitions) == 0 {
		host := script.Host{Fetch: s.networkFetch(feedID, rules, lease, traces, false, nil)}
		return complete(plan.run(ctx, s.engine, source, params, nil, host, &commands, widget))
	}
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
			if rule.usesTab() {
				tab, err := parseNetworkURL(rule.Context)
				if err != nil {
					return err
				}
				origin := networkOrigin(tab)
				if _, exists := tabURLs[origin]; !exists {
					tabURLs[origin] = rule.Context
				}
			}
		}
		if len(tabURLs) > 0 {
			input["tabUrls"] = tabURLs
		}
		data, err := s.browsers.Execute(ctx, Object{"name": "browser.secrets", "input": input}, lease)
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
	host := script.Host{Fetch: s.networkFetch(feedID, rules, lease, traces, len(definitions) > 0, onTabHTTPError), Exec: commands.scriptExec(), RSS: parseRSS}
	if len(definitions) > 0 {
		host.SaveSecrets = func(ctx context.Context, input json.RawMessage) (Object, error) {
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
			_, err := s.browsers.Execute(ctx, Object{"name": "browser.secrets", "input": Object{"scope": secretID, "definitions": definitions, "updates": accepted}}, lease)
			return nil, scriptHostError(err)
		}
	}

	if widget != nil {
		host.Plugins = s.plugins.bindings()
		host.SDK = func(ctx context.Context, request Object, yield func(any) error) error {
			if emptyWidgetSearch(request) {
				return yield(emptyWidgetPage())
			}
			switch request["method"] {
			case "history.query", "history.search", "history.export":
			case "actions.list", "actions.execute":
				ctx = context.WithValue(ctx, actionScopeKey{}, widgetLoaderActions)
			case "cache.getMany", "cache.putMany":
				scope := []any{source.ID, request["namespace"]}
				if lease != nil && lease.pinned {
					scope = append(scope, lease.ID)
				}
				request["namespace"] = "widget-" + fingerprint("widget-cache", scope)
			default:
				return scriptHostError(fail("FORBIDDEN", "SDK operation unavailable to Widgets"))
			}

			return scriptHostError(s.SDK(ctx, request, yield))
		}
	}
	run := func() (script.Result, error) {
		return plan.run(ctx, s.engine, source, params, secrets, host, &commands, widget)
	}
	output, err := run()
	rejected := map[string]string{}
	credentialMu.Lock()
	for key := range failedKeys {
		if value := secrets[key]; value != "" {
			rejected[key] = value
		}
	}
	credentialMu.Unlock()
	if widget["liveWidgetId"] == nil && err != nil && len(rejected) > 0 && errorValue(scriptError(err)).Code == "FEED_LOGIN_REQUIRED" {
		if readErr := readSecrets(rejected); readErr != nil {
			return result, readErr
		}
		for key, value := range rejected {
			if secrets[key] == value {
				return result, scriptError(err)
			}
		}
		output, err = run()
	}
	return complete(output, err)
}

func (s *Server) readCard(ctx context.Context, cardID string) (*liveCardReadResult, error) {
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
	saved, err := latestCardSnapshot(ctx, cardID, card, definition, nil, entries, view.retained)
	if err != nil {
		return nil, err
	}
	var snapshot *Load
	if saved != nil {
		if saved.stored {
			if err := validateStoredItems(ctx, saved.Result.Items); err != nil {
				return nil, err
			}
		}
		snapshot = &saved.Load
	}
	state, err := cardReadState(ctx, cardID, card, definition, pending, snapshot, view.revision)
	if err != nil {
		return nil, err
	}
	return s.projectCard(state, card), nil
}
func (s *Server) loadCard(ctx context.Context, cardID string) (*liveCardReadResult, error) {
	_, state, err := s.refreshCard(ctx, cardID)
	return state, err
}

// Collection consumes the execution result directly; HTTP/SSE use its presentation.
func (s *Server) refreshCard(ctx context.Context, cardID string) (Load, *liveCardReadResult, error) {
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

func (s *Server) refreshResolvedCard(ctx context.Context, cardID string, card Card, execution *feedExecution, maxAge int64) (Load, *liveCardReadResult, error) {
	var lease *BrowserLease
	if execution.mayUseBrowser() {
		lease = s.browsers.Capture(card.BrowserConnectionID)
	}
	load, err := s.loadSharedFeed(ctx, execution, object(card.Patch["params"]), "", lease, maxAge)
	if err != nil {
		return Load{}, nil, err
	}
	if lease != nil && !execution.requiresBrowser() && !lease.Used.Load() {
		lease = nil
	}
	load, view, err := s.commitCardLoad(ctx, cardID, card, execution, lease, load)
	if err != nil {
		return Load{}, nil, err
	}
	state := s.projectCard(view, card)
	event := Event{Name: "liveCard.changed", Payload: Object{"cardId": cardID, "state": state}}
	event.skipStream, _ = ctx.Value(cardLoadStreamKey{}).(string)
	if lease == nil {
		s.events.publish(event)
	} else if err := s.browsers.PublishCurrent(lease, event); err != nil {
		return Load{}, nil, err
	}
	return load, state, nil
}
func (s *Server) commitCardLoad(ctx context.Context, cardID string, card Card, execution *feedExecution, lease *BrowserLease, load Load) (Load, *liveCardReadResult, error) {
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
	previous, err := latestCardSnapshot(ctx, cardID, current, execution.feed, load.Params, entries, s.readonlyCardLoads)
	if err != nil {
		return Load{}, nil, err
	}
	if current.FeedID == rssFeedID {
		load, err = s.resolveRSS(ctx, current.HistoryScopeID, load, previous)
		if err != nil {
			return Load{}, nil, err
		}
	}
	observation := load
	var connectionID string
	if lease != nil && lease.Used.Load() {
		connectionID = lease.ID
	}
	// A newer snapshot from another browser cannot supersede this account's cache hit.
	superseded := previous != nil && previous.BrowserConnectionID == connectionID && previous.FetchedAt > load.FetchedAt
	var snapshot cardSnapshot
	if superseded {
		// A stale completion must never replace or partially serve a newer snapshot.
		if previous.stored {
			if err := validateStoredItems(ctx, previous.Result.Items); err != nil {
				return Load{}, nil, err
			}
		}
		load = previous.Load
		snapshot = *previous
	} else {
		// Accumulate display items separately so history retains the actual collection.
		snapshot, err = s.database.displaySnapshot(ctx, current.HistoryScopeID, load, previous)
		if err != nil {
			return Load{}, nil, err
		}
		snapshot.BrowserConnectionID = connectionID
	}
	state, err := cardReadState(ctx, cardID, current, clone(execution.feed), false, &snapshot.Load, 0)
	if err != nil {
		return Load{}, nil, err
	}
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
		state.Revision = s.nextCardRevision()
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
			state.Revision = s.nextCardRevision()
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

type developerFeedExecution struct {
	DurationMs  int64   `json:"durationMs"`
	LoadedAt    int64   `json:"loadedAt"`
	Params      Object  `json:"params"`
	SourceID    string  `json:"sourceId"`
	FeedID      string  `json:"feedId"`
	FeedVersion float64 `json:"feedVersion"`
}

type developerFeedResult struct {
	Data      []json.RawMessage      `json:"data"`
	Metadata  Object                 `json:"metadata,omitzero"`
	Execution developerFeedExecution `json:"execution"`
	Fetches   []Object               `json:"fetches,omitzero"`
}

func (s *Server) developerRun(ctx context.Context, input Object) (*developerFeedResult, error) {
	ctx, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()
	started := time.Now()
	feedID := text(input["feedId"])
	var execution *feedExecution
	if sourceID := text(input["sourceId"]); sourceID != "" {
		key := feedID
		definition := raw(input["source"])
		secretID := sourceID
		if !boolean(input["useSourceSecrets"]) {
			secretID = "developer:" + sourceID
		}
		source := &Source{ID: sourceID, SecretID: secretID}
		if err := source.compile(ctx, definition); err != nil {
			return nil, err
		}
		feedID = sourceID + ":" + key
		execution = source.execution(key)
		if execution != nil && ctx.Value(evalPreviewKey{}) == true {
			// Check expanded rules, including inherited snippets. Installed
			// Feeds keep the grants from their own manifests.
			if len(array(execution.feed["exec"])) != 0 || len(array(execution.feed["secrets"])) != 0 {
				return nil, fail("FORBIDDEN", "Install the Source before using commands or secrets in eval")
			}
			for _, rule := range execution.plan.network {
				if !rule.usesBrowser() {
					return nil, fail("FORBIDDEN", "Install the Source before using direct network rules in eval")
				}
			}
		}
	} else {
		var err error
		execution, err = s.resolveLoadExecution(ctx, feedID, object(input["params"]))
		if err != nil {
			return nil, err
		}
	}
	if execution == nil {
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
		lease = s.browsers.Capture("")
	}
	load, err := s.executeFeed(ctx, execution, params, lease, traces)
	if err == nil && feedID == rssFeedID {
		load, err = s.resolveRSS(ctx, "daemon", load, nil)
	}
	if err != nil {
		failure := *errorValue(err)
		if traces != nil {
			failure.Diagnostics = traces.snapshot()
		}
		return nil, &failure
	}
	sourceID, _, _ := strings.Cut(feedID, ":")
	items := load.Result.Items
	// Developer runs inspect normalized Source output before the host wraps it.
	if f := s.newsRules().forFeed(load.Result); f != nil {
		items, _ = filterItems(items, func(value json.RawMessage) bool { return f.blocks(object(value)) })
	}
	// The loader already checked the items. Only the resolved metadata also
	// contains values supplied by the Feed template.
	if len(load.Result.Metadata) > 0 {
		if err := schemas["developer.runFeed.output"].Properties["metadata"].Validate(load.Result.Metadata); err != nil {
			return nil, invalid("Invalid Feed metadata: " + err.Error())
		}
	}
	result := &developerFeedResult{
		Data: items, Metadata: load.Result.Metadata,
		Execution: developerFeedExecution{
			DurationMs: time.Since(started).Milliseconds(), LoadedAt: load.LoadedAt,
			Params: load.Params, SourceID: sourceID, FeedID: feedID,
			FeedVersion: number(load.Result.Feed["version"]),
		},
	}
	if traces != nil {
		result.Fetches = traces.snapshot()
	}
	return result, nil
}
