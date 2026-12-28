package server

import (
	"cmp"
	"context"
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/MoeForge/moego/json"
)

const collectionCacheTTL int64 = 60_000
const defaultCollectionInterval int64 = 10 * 60 * 1000

type collectionPolicy struct {
	Next        int64 `json:"next_run_at"`
	Interval    int64 `json:"-"`
	Retry       int64 `json:"retry_interval_ms"`
	RetryAfter  int64 `json:"retry_after,omitempty"`
	waitBrowser bool
	Last        *collectionObservation `json:"last"`
	Changes     Object                 `json:"last_changes"`
	Attempt     *int64                 `json:"last_attempt_at"`
	Fetched     *int64                 `json:"last_fetched_at"`
	Changed     *int64                 `json:"last_changed_at"`
	Outcome     *string                `json:"last_outcome"`
	Error       *string                `json:"last_error"`
	ErrorCode   *string                `json:"last_error_code"`
}
type collectionItem struct {
	Key      string `json:"key"`
	Revision string `json:"revision"`
}
type collectionObservation struct {
	Fetched     int64            `json:"fetched_at"`
	Fingerprint string           `json:"fingerprint"`
	Items       []collectionItem `json:"items"`
}

func emptyCollectionChanges() Object {
	return Object{"added": 0, "removed": 0, "edited": 0, "moved": 0}
}
func newPolicy() *collectionPolicy {
	return &collectionPolicy{Next: now(), Interval: defaultCollectionInterval, Retry: 60000, Changes: emptyCollectionChanges()}
}
func (p *collectionPolicy) restore() {
	p.Retry = max(int64(60000), min(int64(600000), p.Retry))
	p.Next = min(p.Next, now()+p.Interval)
	if p.Changes == nil {
		p.Changes = emptyCollectionChanges()
	}
	if p.Last != nil && p.Last.Fetched > now() {
		p.Last = nil
		p.Next = now()
	}
	if browserOfflineError(p.ErrorCode) {
		p.pauseForBrowser()
	}
	p.Next = max(p.Next, p.RetryAfter)
}
func pointer[T any](v T) *T { return &v }
func (p *collectionPolicy) cached() {
	p.Attempt = pointer(now())
	p.Outcome = pointer("cached")
	p.Error, p.ErrorCode = nil, nil
	p.RetryAfter, p.waitBrowser = 0, false
	p.Retry = 60000
	p.Next = now() + 60000
}
func (p *collectionPolicy) failed(err error) {
	failure := errorValue(err)
	// Request errors (including browser network errors) use ordinary backoff.
	// Persistent configuration failures should not be probed every minute.
	systemic := strings.HasPrefix(failure.Code, "DATABASE_")
	switch failure.Code {
	case "LIVE_CARD_FAILED", "ACTION_NOT_AVAILABLE", "BROWSER_PERMISSION_DENIED", "BROWSER_INVALID_REQUEST", "BROWSER_RESPONSE_TOO_LARGE", "BROWSER_SELECTOR_NOT_FOUND":
		systemic = true
	}
	p.Attempt = pointer(now())
	p.Outcome = pointer("error")
	p.Error = pointer(failure.Message)
	p.ErrorCode = pointer(failure.Code)
	p.RetryAfter, p.waitBrowser = 0, false
	var deferred *deferredLoadError
	if errors.As(err, &deferred) {
		p.RetryAfter = deferred.retryAt
	}
	p.Next = max(*p.Attempt+p.Retry, p.RetryAfter)
	if systemic {
		p.Next = max(*p.Attempt+600000, p.RetryAfter)
		p.Retry = 60000
	} else {
		p.Retry = min(int64(600000), p.Retry*2)
	}
}

// Mixed-transport Feeds may discover a browser dependency only at run time.
// Resume on the next online tick without polling the disconnected browser.
func (p *collectionPolicy) pauseForBrowser() {
	p.waitBrowser = true
	p.Retry = 60000
	p.Next = max(now(), p.RetryAfter)
}
func (p *collectionPolicy) observe(load Load) {
	currentTime := now()
	if load.FetchProtected || load.FetchedAt > currentTime || (p.Last != nil && load.FetchedAt <= p.Last.Fetched) {
		p.cached()
		if load.FetchProtected && load.FetchedAt <= currentTime {
			p.Next = max(currentTime+1000, load.FetchedAt+collectionCacheTTL)
		}
		return
	}
	observation := &collectionObservation{Fetched: load.FetchedAt, Fingerprint: fingerprint("feed-content", []any{load.Params, load.Result.Feed["id"], load.Result.Feed["version"], load.Result.Items, load.Result.Metadata}), Items: []collectionItem{}}
	for _, data := range load.Result.Items {
		item := object(data)
		observation.Items = append(observation.Items, collectionItem{Key: feedItemKey(text(item["id"]), text(item["url"])), Revision: fingerprint("item-content", item)})
	}
	p.Attempt = pointer(now())
	p.Outcome = pointer("fresh")
	p.Error, p.ErrorCode = nil, nil
	p.RetryAfter, p.waitBrowser = 0, false
	p.Retry = 60000
	p.Fetched = pointer(load.FetchedAt)
	if p.Last != nil {
		p.Changes = compareCollectionItems(p.Last.Items, observation.Items)
		if observation.Fingerprint != p.Last.Fingerprint {
			p.Changed = pointer(load.FetchedAt)
		}
	} else {
		p.Changes = emptyCollectionChanges()
	}
	p.Last = observation
	p.Next = now() + p.Interval
}
func compareCollectionItems(previous, current []collectionItem) Object {
	positions := func(items []collectionItem) map[string]int {
		result := make(map[string]int, len(items))
		for index, item := range items {
			if _, seen := result[item.Key]; !seen {
				result[item.Key] = index
			}
		}
		return result
	}
	before := positions(previous)
	added, edited, moved := 0, 0, 0
	for key, index := range positions(current) {
		old, exists := before[key]
		if !exists {
			added++
			continue
		}
		delete(before, key)
		if previous[old].Revision != current[index].Revision {
			edited++
		}
		if old != index {
			moved++
		}
	}
	return Object{"added": added, "removed": len(before), "edited": edited, "moved": moved}
}

func (p *collectionPolicy) status() Object {
	result := clone(p.Changes)
	result["intervalMs"], result["nextRunAt"], result["lastFetchedAt"], result["lastAttemptAt"], result["lastChangedAt"], result["lastError"], result["lastOutcome"] = p.Interval, p.Next, p.Fetched, p.Attempt, p.Changed, p.Error, p.Outcome
	return result
}

type collector struct {
	app              *Server
	mu               sync.Mutex
	policies         map[string]*collectionPolicy
	bindings         map[string]string
	active           map[string]bool
	probes           map[string]int64
	wakeSignal       chan struct{}
	done             chan struct{}
	workers          sync.WaitGroup
	persistenceError any
	dirty            bool
	nextSave         int64
	autoIntervals    map[string]int64
	cards            []scopedCard
	cardsRevision    uint64
	grouped          map[string][]scopedCard
	requestKeys      map[string]string
	nextMaintenance  int64
	nextRetention    int64
}

func newCollector(app *Server) *collector {
	return &collector{app: app, policies: map[string]*collectionPolicy{}, bindings: map[string]string{}, active: map[string]bool{}, probes: map[string]int64{}, wakeSignal: make(chan struct{}, 1), done: make(chan struct{})}
}
func (c *collector) start() (failure error) {
	defer func() {
		if failure != nil {
			close(c.done)
		}
	}()
	rows, err := c.app.database.history.Query("SELECT stream_key,state_json FROM collection_policies")
	if err != nil {
		return err
	}
	for rows.Next() {
		var key, value string
		if err := rows.Scan(&key, &value); err != nil {
			rows.Close()
			return err
		}
		p := newPolicy()
		if json.Unmarshal([]byte(value), p) != nil {
			p = newPolicy()
			c.app.logs.write("warn", "newsnext::collection", "Resetting unreadable collection policy")
		}
		p.restore()
		c.policies[key] = p
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return err
	}
	rows, err = c.app.database.history.Query("SELECT request_key,stream_key FROM collection_bindings")
	if err != nil {
		return err
	}
	for rows.Next() {
		var request, key string
		if err := rows.Scan(&request, &key); err != nil {
			rows.Close()
			return err
		}
		c.bindings[request] = key
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return err
	}
	events, cancel := c.app.Subscribe()
	go func() {
		defer close(c.done)
		defer func() { cancel() }()
		select {
		case <-c.app.ready:
		case <-c.app.ctx.Done():
			return
		}
		timer := time.NewTimer(0)
		defer timer.Stop()
		for {
			select {
			case <-timer.C:
			case <-c.wakeSignal:
			case event, ok := <-events:
				if !ok {
					if c.app.ctx.Err() != nil {
						return
					}
					cancel()
					events, cancel = c.app.Subscribe()
					c.rescheduleFeeds(false)
					timer.Reset(c.tick())
					continue
				}
				switch event.Name {
				case "browser.selectionChanged":
					c.rescheduleFeeds(true)
				case "browser.changed":
					// Every connection can change the availability of a pinned stream.
					c.app.events.publish(Event{Name: "collection.changed", Payload: Object{}})
				case "source.catalogChanged":
					c.rescheduleFeeds(false)
				default:
					continue
				}
			case <-c.app.ctx.Done():
				return
			}
			timer.Reset(c.tick())
		}
	}()
	return nil
}
func (c *collector) rescheduleFeeds(browserOnly bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	due := now()
	for key, cards := range c.groups() {
		card := cards[0].Card
		p := c.policies[key]
		if p == nil || (!browserOnly && card.FeedID == rssFeedID) {
			continue
		}
		if browserOnly {
			if _, requiresBrowser := c.app.collectionFeed(card); card.BrowserConnectionID != "" || !requiresBrowser && !p.waitBrowser {
				continue
			}
		}
		// A new Source definition may no longer need a browser.
		p.waitBrowser = false
		p.Next = max(due, p.RetryAfter)
		c.dirty = true
	}
}
func (c *collector) wake() {
	select {
	case c.wakeSignal <- struct{}{}:
	default:
	}
}
func (c *collector) streamKey(request string) string {
	if key := c.bindings[request]; key != "" {
		return key
	}
	return request
}

// History normalization is independent of transport. Schedule separate work
// when two cards with a common history use different browser sessions.
func collectionKey(stream, connectionID string) string {
	if connectionID == "" {
		return stream
	}
	return fingerprint("browser-collection", []any{stream, connectionID})
}

func (c *collector) groups() map[string][]scopedCard {
	if c.requestKeys == nil || c.cardsRevision != c.app.workspace.revision() {
		data, revision := c.app.workspace.readDataRevision()
		c.cards, _ = scopedCards(data, nil, nil)
		c.autoIntervals = map[string]int64{}
		for _, board := range data.Boards {
			interval := defaultCollectionInterval
			if config := board.AutoCollection; config != nil {
				interval = config.IntervalMs
				if !config.Enabled {
					interval = 0
				}
			}
			for _, cardID := range board.Now.LiveCards {
				c.autoIntervals[cardID] = interval
			}
		}
		c.cardsRevision = revision
		c.requestKeys = make(map[string]string, len(c.cards))
		for _, card := range c.cards {
			c.requestKeys[card.ID] = requestKey(card.Card.HistoryScopeID, card.Card.FeedID, object(card.Card.Patch["params"]))
		}
		c.grouped = nil
	}
	if c.grouped != nil {
		return c.grouped
	}
	groups := map[string][]scopedCard{}
	requests := map[string]bool{}
	for _, card := range c.cards {
		request := c.requestKeys[card.ID]
		key := collectionKey(c.streamKey(request), card.Card.BrowserConnectionID)
		requests[request] = true
		groups[key] = append(groups[key], card)
	}
	for request := range c.bindings {
		if !requests[request] {
			delete(c.bindings, request)
			c.dirty = true
		}
	}
	for key := range c.policies {
		if len(groups[key]) == 0 && !c.active[key] {
			delete(c.policies, key)
			c.dirty = true
		}
	}
	for id := range c.probes {
		if c.requestKeys[id] == "" {
			delete(c.probes, id)
		}
	}
	c.grouped = groups
	return groups
}

// Shared streams follow the fastest enabled Board without duplicating collection.
func (c *collector) interval(cards []scopedCard) int64 {
	var interval int64
	for _, card := range cards {
		value := c.autoIntervals[card.ID]
		if value > 0 && (interval == 0 || value < interval) {
			interval = value
		}
	}
	return interval
}
func (c *collector) configurePolicy(p *collectionPolicy, interval int64) {
	if interval > 0 && p.Interval != interval {
		p.Interval = interval
		if p.Outcome != nil && *p.Outcome == "fresh" && p.Attempt != nil {
			p.Next = *p.Attempt + interval
		}
		c.dirty = true
	}
}
func (c *collector) tick() time.Duration {
	if c.app.Config.Readonly {
		return 24 * time.Hour
	}
	c.mu.Lock()
	groups := c.groups()
	current := now()
	next := current + 60000 // Recheck wall-clock deadlines during cache maintenance.
	keys := []string{}
	for key, cards := range groups {
		interval := c.interval(cards)
		if interval == 0 {
			continue
		}
		if p := c.policies[key]; p != nil {
			c.configurePolicy(p, interval)
			if p.waitBrowser && c.app.browsers.onlineContext(cards[0].Card.BrowserConnectionID) == nil {
				continue
			}
			if p.Next > current {
				next = min(next, p.Next)
				continue
			}
		}
		if c.active[key] || len(c.active) >= 8 {
			continue
		}
		available, requiresBrowser := c.app.collectionFeed(cards[0].Card)
		if available && (!requiresBrowser || c.app.browsers.onlineContext(cards[0].Card.BrowserConnectionID) != nil) {
			keys = append(keys, key)
		}
	}
	due := func(key string) int64 {
		if p := c.policies[key]; p != nil {
			return p.Next
		}
		return 0
	}
	slices.SortFunc(keys, func(a, b string) int {
		return cmp.Or(cmp.Compare(due(a), due(b)), cmp.Compare(a, b))
	})
	for _, key := range keys {
		if len(c.active) >= 8 {
			break
		}
		cards := groups[key]
		slices.SortFunc(cards, func(a, b scopedCard) int { return cmp.Compare(c.probes[a.ID], c.probes[b.ID]) })
		for _, card := range cards {
			if c.autoIntervals[card.ID] == 0 {
				continue
			}
			c.probes[card.ID] = now()
			c.active[key] = true
			c.workers.Add(1)
			go c.collect(card, key, c.app.browsers.onlineContext(card.Card.BrowserConnectionID))
			break
		}
	}
	if c.dirty && c.nextSave == 0 {
		c.nextSave = current + 1000
	}
	save := c.dirty && c.nextSave <= current
	if c.dirty && !save {
		next = min(next, c.nextSave)
	}
	if c.nextRetention <= current {
		c.nextRetention = current + dayMillis
		c.workers.Go(func() {
			if err := c.app.applyStorageRetention(c.app.ctx); err != nil && c.app.ctx.Err() == nil && c.app.logs != nil {
				c.app.logs.write("warn", "newsnext::storage", err.Error())
			}
		})
	}
	maintain := c.nextMaintenance <= current
	if maintain {
		c.nextMaintenance = current + 60000
	}
	next = min(next, c.nextMaintenance, c.nextRetention)
	c.mu.Unlock()
	if save {
		c.save()
	}
	if maintain {
		if err := c.app.maintainCache(c.app.ctx); err != nil && c.app.ctx.Err() == nil && c.app.logs != nil {
			c.app.logs.write("warn", "newsnext::cache", err.Error())
		}
	}
	return time.Duration(max(int64(0), next-now())) * time.Millisecond
}
func (c *collector) collect(card scopedCard, key string, connection context.Context) {
	defer c.workers.Done()
	changed := false
	defer func() {
		c.mu.Lock()
		delete(c.active, key)
		if c.grouped != nil && len(c.grouped[key]) == 0 && c.policies[key] != nil {
			c.dirty = true
			delete(c.policies, key)
		}
		c.mu.Unlock()
		if changed {
			c.app.events.publish(Event{Name: "collection.changed", Payload: Object{}})
		}
		c.wake()
	}()
	ctx := c.app.ctx
	onlineAtStart := connection
	execution, err := c.app.resolveLoadExecution(ctx, card.Card.FeedID, object(card.Card.Patch["params"]))
	if execution == nil || !execution.requiresBrowser() {
		connection = nil
	} else if connection == nil {
		return
	}
	if connection != nil {
		if connection.Err() != nil {
			return
		}
		collection, cancel := context.WithCancel(ctx)
		defer cancel()
		stop := context.AfterFunc(connection, cancel)
		defer stop()
		ctx = collection
	}
	var load Load
	if err == nil && execution != nil {
		load, _, err = c.app.refreshResolvedCard(ctx, card.ID, card.Card, execution, collectionCacheTTL)
	}
	current, ok := c.app.workspace.readCard(card.ID)
	if !ok || canonical(current) != canonical(card.Card) {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if ctx.Err() != nil || (connection != nil && connection.Err() != nil) {
		return
	}
	if err != nil && errorValue(err).Code == "BROWSER_CHANGED" {
		if p := c.policies[key]; p != nil {
			p.Next = max(now(), p.RetryAfter)
		}
		c.dirty = true
		return
	}
	if err != nil {
		p := c.policies[key]
		if p == nil {
			p = newPolicy()
			c.policies[key] = p
		}
		firstFailure := p.Outcome == nil || *p.Outcome != "error" || browserOfflineError(p.ErrorCode)
		p.failed(err)
		// A script can throw an offline code while the same session is healthy.
		// Keep its normal backoff instead of immediately waking in a loop.
		if browserOfflineError(p.ErrorCode) && (onlineAtStart == nil || onlineAtStart.Err() != nil) {
			p.pauseForBrowser()
		}
		if firstFailure && !browserOfflineError(p.ErrorCode) {
			c.app.events.publish(Event{Name: "collection.failed", Payload: Object{"cardId": card.ID, "feedId": card.Card.FeedID}})
		}
		c.app.logs.write("warn", "newsnext::collection", fmt.Sprintf("Automatic load failed: %v", err))
	} else if load.Result.Feed == nil {
		// An unresolved or removed definition has no execution result. Delay
		// the next probe instead of immediately waking an unscheduled group.
		p := c.policies[key]
		if p == nil {
			p = newPolicy()
			c.policies[key] = p
		}
		p.cached()
	} else {
		resolved := fingerprint("stream", []any{card.Card.HistoryScopeID, load.Result.Feed["id"], load.Result.Feed["version"], load.Params})
		request := requestKey(card.Card.HistoryScopeID, card.Card.FeedID, object(card.Card.Patch["params"]))
		if c.bindings[request] != resolved {
			c.bindings[request] = resolved
			c.grouped = nil
		}
		resolved = collectionKey(resolved, card.Card.BrowserConnectionID)
		p := c.policies[resolved]
		if p == nil {
			p = newPolicy()
			c.policies[resolved] = p
		}
		c.configurePolicy(p, c.interval(c.groups()[resolved]))
		p.observe(load)
	}
	c.dirty = true
	changed = true
}
func browserOfflineError(code *string) bool {
	return code != nil && (*code == "BROWSER_DISCONNECTED" || *code == "BROWSER_NOT_SELECTED")
}
func (c *collector) save() {
	c.mu.Lock()
	defer c.mu.Unlock()
	if !c.dirty {
		return
	}
	err := c.app.database.transaction(func(tx *sql.Tx) error {
		if _, err := tx.Exec("DELETE FROM collection_policies"); err != nil {
			return err
		}
		if _, err := tx.Exec("DELETE FROM collection_bindings"); err != nil {
			return err
		}
		for key, p := range c.policies {
			if _, err := tx.Exec("INSERT INTO collection_policies VALUES(?,?) ON CONFLICT(stream_key) DO UPDATE SET state_json=excluded.state_json", key, string(raw(p))); err != nil {
				return err
			}
		}
		for request, key := range c.bindings {
			if _, err := tx.Exec("INSERT INTO collection_bindings VALUES(?,?) ON CONFLICT(request_key) DO UPDATE SET stream_key=excluded.stream_key", request, key); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		c.persistenceError = err.Error()
		c.nextSave = now() + 60000
	} else {
		c.persistenceError = nil
		c.dirty = false
		c.nextSave = 0
	}
}
func (c *collector) Status(ctx context.Context) (any, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	groups := c.groups()
	keys := []string{}
	for key := range groups {
		keys = append(keys, key)
	}
	slices.Sort(keys)
	counts := map[string]int{}
	rows, err := c.app.database.history.QueryContext(ctx, "SELECT worker_id,feed_id,feed_version,params_json,observation_count FROM history_datasets")
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var scope, feed, params string
		var version, count int
		if err := rows.Scan(&scope, &feed, &version, &params, &count); err != nil {
			rows.Close()
			return nil, err
		}
		var value any
		json.Unmarshal([]byte(params), &value)
		counts[fingerprint("stream", []any{scope, feed, version, value})] = count
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return nil, err
	}
	streams := []any{}
	for _, key := range keys {
		cards := groups[key]
		card := cards[0].Card
		p := c.policies[key]
		if p == nil {
			p = newPolicy()
		}
		activity := "scheduled"
		if c.active[key] {
			activity = "loading"
		} else if p.Outcome != nil && *p.Outcome == "error" && p.Next > now() {
			activity = "backoff"
		} else if p.Next <= now() {
			activity = "due"
		}
		_, requiresBrowser := c.app.collectionFeed(card)
		if (requiresBrowser || p.waitBrowser) && c.app.browsers.onlineContext(card.BrowserConnectionID) == nil || c.interval(cards) == 0 && !c.active[key] {
			activity = "paused"
		}
		ids := []string{}
		for _, card := range cards {
			ids = append(ids, card.ID)
		}
		slices.Sort(ids)
		dataset := c.bindings[c.requestKeys[cards[0].ID]]
		resolved := dataset != ""
		var count any
		if resolved {
			count = counts[dataset]
		}
		streams = append(streams, Object{"streamId": key, "feedId": card.FeedID, "historyScopeId": card.HistoryScopeID, "cardIds": ids, "resolved": resolved, "observationCount": count, "activity": activity, "policy": p.status()})
	}
	pending := 0
	if c.dirty {
		pending = len(c.policies)
	}
	return Object{"initialized": true, "sampledAt": now(), "persistenceError": c.persistenceError, "pendingWrites": pending, "streams": streams}, nil
}
func (c *collector) close() {
	if c.done != nil {
		<-c.done
	}
	c.workers.Wait()
	if !c.app.Config.Readonly {
		c.save()
	}
}
