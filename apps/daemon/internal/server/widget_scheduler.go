package server

import (
	"context"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
	_ "time/tzdata"

	"github.com/MoeForge/moego/json"
	"github.com/robfig/cron/v3"
)

func widgetInterval(value string) (time.Duration, error) {
	if len(value) < 2 {
		return 0, invalid("Invalid Widget interval")
	}
	unit := map[byte]time.Duration{'s': time.Second, 'm': time.Minute, 'h': time.Hour, 'd': 24 * time.Hour}[value[len(value)-1]]
	amount, err := strconv.ParseInt(value[:len(value)-1], 10, 64)
	if err != nil || unit == 0 || amount < 1 || amount > int64(365*24*time.Hour/unit) {
		return 0, invalid("Invalid Widget interval")
	}
	duration := time.Duration(amount) * unit
	if duration < 10*time.Second {
		return 0, invalid("Widget intervals must be at least 10 seconds")
	}
	return duration, nil
}
func validateWidgetTriggers(on Object) error {
	if value := on["visible"]; value != nil {
		interval := text(object(value)["interval"])
		if interval != "" {
			if _, err := widgetInterval(interval); err != nil {
				return err
			}
		}
	}
	for _, entry := range array(on["schedule"]) {
		if _, err := parseWidgetSchedule(object(entry)); err != nil {
			return err
		}
	}
	return nil
}

var widgetCronParser = cron.NewParser(cron.Minute | cron.Hour | cron.Dom | cron.Month | cron.Dow)

func parseWidgetSchedule(entry Object) (cron.Schedule, error) {
	expression, timezone := text(entry["cron"]), text(entry["timezone"])
	if len(strings.Fields(expression)) != 5 {
		return nil, invalid("Widget cron requires five fields: minute hour day month weekday")
	}
	if _, err := time.LoadLocation(timezone); err != nil {
		return nil, invalid("Invalid Widget schedule timezone")
	}
	schedule, err := widgetCronParser.Parse("CRON_TZ=" + timezone + " " + expression)
	if err != nil {
		return nil, invalid("Invalid Widget cron: " + err.Error())
	}
	if schedule.Next(time.Now()).IsZero() {
		return nil, invalid("Widget cron has no future occurrence")
	}
	return schedule, nil
}
func nextWidgetSchedule(entry Object, after time.Time) time.Time {
	schedule, err := parseWidgetSchedule(entry)
	if err != nil {
		return time.Time{}
	}
	return schedule.Next(after)
}

type widgetTarget struct {
	connectionID string
	id           string
	cards        []string
	params       Object
	on           Object
	key          string
	watch        []string
}
type widgetJob struct {
	next    []time.Time
	pending string
	active  bool
	cancel  context.CancelFunc
}
type widgetScheduler struct {
	startupPending map[string]bool
	widgets        *widgets
	mu             sync.Mutex
	changed        map[string]bool
	jobs           map[string]*widgetJob
	done           chan struct{}
	workers        sync.WaitGroup
	completed      chan string
}

func (i *widgets) startScheduler() error {
	if i.app.Config.Readonly {
		return nil
	}
	pending, err := i.pendingDataChanges(i.app.ctx)
	if err != nil {
		return err
	}
	scheduler := &widgetScheduler{startupPending: pending, widgets: i, changed: map[string]bool{}, jobs: map[string]*widgetJob{}, done: make(chan struct{}), completed: make(chan string, 4)}
	i.scheduler = scheduler
	go scheduler.run()
	return nil
}

func widgetWatchCards(data ApplicationData, manifest, params Object, cards []string) []string {
	changed := object(manifest["on"])["data_changed"]
	if changed == nil {
		return nil
	}
	if configured := stringArray(object(changed)["cards"]); len(configured) != 0 {
		return configured
	}
	watch := []string{}
	useScope := true
	for name, raw := range object(manifest["params"]) {
		if object(raw)["type"] == "liveCards" {
			useScope = false
			watch = append(watch, stringArray(params[name])...)
		}
	}
	for _, raw := range object(object(manifest["loader"])["queries"]) {
		query := object(raw)
		if implicitWidgetQuery(query) {
			useScope = true
			continue
		}
		for _, boardID := range stringArray(query["boardIds"]) {
			watch = append(watch, data.Boards[boardID].Now.LiveCards...)
		}
		watch = append(watch, stringArray(query["cardIds"])...)
	}
	if useScope {
		watch = append(watch, cards...)
	}
	slices.Sort(watch)
	return slices.Compact(watch)
}

// A daemon may stop between a committed collection and its in-memory notification.
// Compare completed Widget runs with the committed observations they could have read.
func (i *widgets) pendingDataChanges(ctx context.Context) (map[string]bool, error) {
	pending := map[string]bool{}
	var data ApplicationData
	var versions map[string]cardProjectionVersion
	for _, target := range i.targets() {
		if target.on["data_changed"] == nil {
			continue
		}
		if versions == nil {
			data = i.app.workspace.readData()
			var err error
			versions, err = i.app.database.cardProjectionVersions(ctx)
			if err != nil {
				return nil, err
			}
		}
		var latest int64
		for _, id := range target.watch {
			v, ok := versions[id]
			if card, exists := data.LiveCards[id]; ok && exists && v.matches(card) {
				latest = max(latest, v.revision)
			}
		}
		if latest == 0 {
			continue
		}
		i.mu.RLock()
		manifest := i.definitions[target.id].manifest
		i.mu.RUnlock()
		key, _, err := widgetCacheKey(data, target.id, target.connectionID, manifest, target.cards, target.params)
		if err != nil {
			// The target may reference a removed input. Its normal execution reports that error.
			pending[target.key] = true
			continue
		}
		entries, err := i.app.database.GetCache(ctx, "widget-snapshot:", []string{key + ":scope"}, true)
		if err != nil {
			return nil, err
		}
		var scope widgetCacheScope
		if entry, ok := entries[key+":scope"]; ok {
			// Earlier or unreadable cache metadata has no proven watermark.
			if err := json.Unmarshal(entry.Value, &scope); err != nil {
				scope.ObservedThrough = 0
			}
		}
		if scope.ObservedThrough < latest {
			pending[target.key] = true
		}
	}
	return pending, nil
}
func (s *widgetScheduler) dataChanged(cardID string) {
	s.mu.Lock()
	s.changed[cardID] = true
	s.mu.Unlock()
}
func (i *widgets) targets() []widgetTarget {
	i.targetMu.Lock()
	defer i.targetMu.Unlock()
	stateRevision := i.app.workspace.revision()
	i.mu.RLock()
	filesRevision := i.revision
	if i.targetsReady && i.targetsState == stateRevision && i.targetsFiles == filesRevision {
		i.mu.RUnlock()
		return i.targetsCache
	}
	definitions := i.definitions
	i.mu.RUnlock()
	data, stateRevision := i.app.workspace.readDataRevision()
	targets := map[string]widgetTarget{}
	add := func(id, connectionID string, manifest Object, cards []string, overrides Object, available map[string]Card) {
		on := object(manifest["on"])
		if manifest["loader"] == nil || (len(array(on["schedule"])) == 0 && on["data_changed"] == nil) {
			return
		}
		cards, params, err := resolveWidgetInputs(i.app.ctx, manifest, overrides, cards, available)
		if err != nil {
			return
		}
		watch := widgetWatchCards(data, manifest, params, cards)
		key := id + ":" + fingerprint("widget-target", []any{widgetDataIdentity(manifest), manifest["on"], cards, params, watch, connectionID})
		targets[key] = widgetTarget{connectionID: connectionID, id: id, cards: cards, params: params, on: on, key: key, watch: watch}
	}
	placed := map[string]bool{}
	for _, boardID := range data.BoardOrder {
		board := data.Boards[boardID]
		for _, instanceID := range board.Next.LiveWidgets {
			instance := data.LiveWidgets[instanceID]
			placed[instance.WidgetID] = true
			manifest := definitions[instance.WidgetID].manifest
			if manifest == nil {
				continue
			}
			cards := widgetCards(manifest, board)
			add(instance.WidgetID, instance.BrowserConnectionID, manifest, cards, object(instance.Patch["params"]), data.LiveCards)
		}
	}
	for id, def := range definitions {
		if !placed[id] {
			manifest := def.manifest
			add(id, "", manifest, stringArray(object(object(manifest["on"])["data_changed"])["cards"]), Object{}, nil)
		}
	}
	result := []widgetTarget{}
	for _, target := range targets {
		result = append(result, target)
	}
	slices.SortFunc(result, func(a, b widgetTarget) int { return strings.Compare(a.key, b.key) })
	i.targetsCache, i.targetsReady = result, true
	i.targetsState, i.targetsFiles = stateRevision, filesRevision
	return result
}
func (s *widgetScheduler) tick(at time.Time) {
	s.mu.Lock()
	changes := s.changed
	s.changed = map[string]bool{}
	s.mu.Unlock()
	current := map[string]bool{}
	targets := s.widgets.targets()
	for _, target := range targets {
		current[target.key] = true
		job := s.jobs[target.key]
		schedules := array(target.on["schedule"])
		if job == nil {
			job = &widgetJob{}
			for _, entry := range schedules {
				job.next = append(job.next, nextWidgetSchedule(object(entry), at))
			}
			s.jobs[target.key] = job
		}
		for index, next := range job.next {
			if !next.IsZero() && !at.Before(next) {
				job.pending = "schedule"
				job.next[index] = nextWidgetSchedule(object(schedules[index]), at)
			}
		}
		if target.on["data_changed"] != nil {
			if s.startupPending[target.key] {
				job.pending = "data_changed"
			}
			for _, cardID := range target.watch {
				if changes[cardID] {
					job.pending = "data_changed"
					break
				}
			}
		}
	}
	s.startupPending = nil
	active := 0
	for key, job := range s.jobs {
		if !current[key] {
			job.pending = ""
			if job.cancel != nil {
				job.cancel()
			}
			if !job.active {
				delete(s.jobs, key)
			}
		}
		if job.active {
			active++
		}
	}
	for _, target := range targets {
		job := s.jobs[target.key]
		if job == nil || job.active || job.pending == "" || active >= 4 {
			continue
		}
		trigger := job.pending
		job.pending = ""
		job.active = true
		active++
		execution, cancel := context.WithCancel(s.widgets.app.ctx)
		job.cancel = cancel
		s.workers.Add(1)
		go func(target widgetTarget) {
			defer cancel()
			defer s.workers.Done()
			_, err := s.widgets.execute(execution, widgetDataRequest{scheduled: &target, trigger: trigger})
			if err != nil && s.widgets.app.ctx.Err() == nil {
				s.widgets.app.logs.write("warn", "newsnext::widgets", fmt.Sprintf("Widget %s (%s): %v", target.id, trigger, err))
			}
			select {
			case s.completed <- target.key:
			case <-s.widgets.app.ctx.Done():
			}
		}(target)
	}
}
func (s *widgetScheduler) run() {
	defer close(s.done)
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	s.tick(time.Now())
	for {
		select {
		case at := <-ticker.C:
			s.tick(at)
		case key := <-s.completed:
			if job := s.jobs[key]; job != nil {
				job.active = false
				job.cancel = nil
			}
		case <-s.widgets.app.ctx.Done():
			s.workers.Wait()
			return
		}
	}
}
