package server

import (
	"context"
	"database/sql"
	"fmt"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/MoeForge/moego/json"
)

const defaultCollectionInterval int64 = 10 * 60 * 1000

type collectionPolicy struct {
	Next      int64                  `json:"next_run_at"`
	Interval  int64                  `json:"-"`
	Retry     int64                  `json:"retry_interval_ms"`
	Last      *collectionObservation `json:"last"`
	Changes   Object                 `json:"last_changes"`
	Attempt   *int64                 `json:"last_attempt_at"`
	Fetched   *int64                 `json:"last_fetched_at"`
	Changed   *int64                 `json:"last_changed_at"`
	Outcome   *string                `json:"last_outcome"`
	Error     *string                `json:"last_error"`
	ErrorCode *string                `json:"last_error_code"`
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
}
func pointer[T any](v T) *T { return &v }
func (p *collectionPolicy) cached() {
	p.Attempt = pointer(now())
	p.Outcome = pointer("cached")
	p.Error, p.ErrorCode = nil, nil
	p.Retry = 60000
	p.Next = now() + 60000
}
func (p *collectionPolicy) failed(err error) {
	failure := errorValue(err)
	systemic := strings.HasPrefix(failure.Code, "BROWSER_") || strings.HasPrefix(failure.Code, "DATABASE_") || failure.Code == "LIVE_CARD_FAILED" || failure.Code == "ACTION_NOT_AVAILABLE"
	p.Attempt = pointer(now())
	p.Outcome = pointer("error")
	p.Error = pointer(failure.Message)
	p.ErrorCode = pointer(failure.Code)
	p.Next = now() + p.Retry
	if systemic {
		p.Next = now() + 600000
		p.Retry = 60000
	} else {
		p.Retry = min(int64(600000), p.Retry*2)
	}
}
func (p *collectionPolicy) observe(load Load) {
	currentTime := now()
	if load.FetchProtected || load.FetchedAt > currentTime || (p.Last != nil && load.FetchedAt <= p.Last.Fetched) {
		p.cached()
		return
	}
	observation := &collectionObservation{Fetched: load.FetchedAt, Fingerprint: fingerprint("feed-content", []any{load.Params, load.Result.Feed["id"], load.Result.Feed["version"], load.Result.Items, load.Result.Metadata}), Items: []collectionItem{}}
	for _, data := range load.Result.Items {
		item := object(data)
		observation.Items = append(observation.Items, collectionItem{Key: feedItemKey(item), Revision: fingerprint("item-content", item)})
	}
	p.Attempt = pointer(now())
	p.Outcome = pointer("fresh")
	p.Error, p.ErrorCode = nil, nil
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
			result[item.Key] = index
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
	cardsLoaded      bool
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
		ticker := time.NewTicker(time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ticker.C:
			case <-c.wakeSignal:
			case event, ok := <-events:
				if !ok {
					if c.app.ctx.Err() != nil {
						return
					}
					cancel()
					events, cancel = c.app.Subscribe()
					c.rescheduleAuthored(false)
					c.tick()
					continue
				}
				switch event.Name {
				case "browser.selectionChanged":
					c.rescheduleAuthored(true)
					c.app.events.publish(Event{Name: "collection.changed", Payload: Object{}})
				case "browser.offline":
					c.app.events.publish(Event{Name: "collection.changed", Payload: Object{}})
				case "source.catalogChanged":
					c.rescheduleAuthored(false)
				default:
					continue
				}
			case <-c.app.ctx.Done():
				return
			}
			c.tick()
		}
	}()
	return nil
}
func (c *collector) rescheduleAuthored(browserOnly bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	due := now()
	for key, cards := range c.groups() {
		feedID := cards[0].Card.FeedID
		p := c.policies[key]
		if p == nil || feedID == rssFeedID {
			continue
		}
		if browserOnly {
			if _, requiresBrowser := c.app.collectionFeed(feedID); !requiresBrowser {
				continue
			}
		}
		p.Next = due
		c.dirty = true
	}
}
func (c *collector) wake() {
	select {
	case c.wakeSignal <- struct{}{}:
	default:
	}
}
func (c *collector) key(card Card) string {
	request := requestKey(card.HistoryScopeID, card.FeedID, object(card.Patch["params"]))
	if key := c.bindings[request]; key != "" {
		return key
	}
	return request
}
func (c *collector) groups() map[string][]scopedCard {
	if !c.cardsLoaded || c.cardsRevision != c.app.workspace.revision() {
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
		c.cardsRevision, c.cardsLoaded = revision, true
	}
	groups := map[string][]scopedCard{}
	requests, streams, cards := map[string]bool{}, map[string]bool{}, map[string]bool{}
	for _, card := range c.cards {
		key := c.key(card.Card)
		requests[requestKey(card.Card.HistoryScopeID, card.Card.FeedID, object(card.Card.Patch["params"]))] = true
		streams[key], cards[card.ID] = true, true
		groups[key] = append(groups[key], card)
	}
	for request := range c.bindings {
		if !requests[request] {
			delete(c.bindings, request)
			c.dirty = true
		}
	}
	for key := range c.policies {
		if !streams[key] && !c.active[key] {
			delete(c.policies, key)
			c.dirty = true
		}
	}
	for id := range c.probes {
		if !cards[id] {
			delete(c.probes, id)
		}
	}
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
func (c *collector) tick() {
	if c.app.Config.Readonly {
		return
	}
	c.mu.Lock()
	groups := c.groups()
	online := c.app.browsers.onlineContext()
	keys := []string{}
	for key, cards := range groups {
		interval := c.interval(cards)
		if interval == 0 {
			continue
		}
		if p := c.policies[key]; p != nil {
			c.configurePolicy(p, interval)
		}
		available, requiresBrowser := c.app.collectionFeed(cards[0].Card.FeedID)
		if available && (!requiresBrowser || online != nil) {
			keys = append(keys, key)
		}
	}
	sort.Slice(keys, func(a, b int) bool {
		at := func(key string) int64 {
			if p := c.policies[key]; p != nil {
				return p.Next
			}
			return 0
		}
		if at(keys[a]) != at(keys[b]) {
			return at(keys[a]) < at(keys[b])
		}
		return keys[a] < keys[b]
	})
	for _, key := range keys {
		if len(c.active) >= 8 {
			break
		}
		if c.active[key] || (c.policies[key] != nil && c.policies[key].Next > now()) {
			continue
		}
		cards := groups[key]
		sort.Slice(cards, func(a, b int) bool { return c.probes[cards[a].ID] < c.probes[cards[b].ID] })
		for _, card := range cards {
			if c.autoIntervals[card.ID] == 0 {
				continue
			}
			c.probes[card.ID] = now()
			c.active[key] = true
			c.workers.Add(1)
			go c.collect(card, key, online)
			break
		}
	}
	save := c.dirty && c.nextSave <= now()
	if c.nextRetention <= now() {
		c.nextRetention = now() + dayMillis
		c.workers.Go(func() {
			if err := c.app.applyStorageRetention(c.app.ctx); err != nil && c.app.ctx.Err() == nil && c.app.logs != nil {
				c.app.logs.write("warn", "newsnext::storage", err.Error())
			}
		})
	}
	maintain := c.nextMaintenance <= now()
	if maintain {
		c.nextMaintenance = now() + 60000
	}
	c.mu.Unlock()
	if save {
		c.save()
	}
	if maintain {
		if err := c.app.maintainCache(c.app.ctx); err != nil && c.app.ctx.Err() == nil && c.app.logs != nil {
			c.app.logs.write("warn", "newsnext::cache", err.Error())
		}
	}
}
func (c *collector) collect(card scopedCard, key string, connection context.Context) {
	defer c.workers.Done()
	changed := false
	defer func() {
		c.mu.Lock()
		delete(c.active, key)
		c.mu.Unlock()
		if changed {
			c.app.events.publish(Event{Name: "collection.changed", Payload: Object{}})
		}
		c.wake()
	}()
	ctx := c.app.ctx
	execution, err := c.app.resolveFeedExecution(ctx, card.Card.FeedID)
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
		load, _, err = c.app.refreshResolvedCard(ctx, card.ID, card.Card, execution)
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
			p.Next = now()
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
		c.bindings[requestKey(card.Card.HistoryScopeID, card.Card.FeedID, object(card.Card.Patch["params"]))] = resolved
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
	sort.Strings(keys)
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
	online := c.app.browsers.onlineContext() != nil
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
		_, requiresBrowser := c.app.collectionFeed(card.FeedID)
		if !online && requiresBrowser || c.interval(cards) == 0 && !c.active[key] {
			activity = "paused"
		}
		ids := []string{}
		for _, card := range cards {
			ids = append(ids, card.ID)
		}
		sort.Strings(ids)
		resolved := c.bindings[requestKey(card.HistoryScopeID, card.FeedID, object(card.Patch["params"]))] != ""
		var count any
		if resolved {
			count = counts[key]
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
