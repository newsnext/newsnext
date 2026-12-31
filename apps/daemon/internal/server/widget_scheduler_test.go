package server

import (
	"context"
	"net/http"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/MoeForge/moego/json"
	"newsnext/server/internal/script"
)

func TestWidgetIntervalsAndCronSchedule(t *testing.T) {
	for _, value := range []string{"0s", "9s", "366d", "1x", "999999999999999999h"} {
		if _, err := widgetInterval(value); err == nil {
			t.Fatalf("Accepted invalid interval %s", value)
		}
	}
	if duration, err := widgetInterval("5m"); err != nil || duration != 5*time.Minute {
		t.Fatalf("Interval: %v %v", duration, err)
	}
	entry := Object{"cron": "0 9 * * *", "timezone": "Asia/Shanghai"}
	at := time.Date(2026, 11, 11, 0, 59, 0, 0, time.UTC)
	if next := nextWidgetSchedule(entry, at); next.Sub(at) != time.Minute {
		t.Fatalf("Daily schedule: %v", next)
	}
	if next := nextWidgetSchedule(entry, at.Add(time.Minute)); next.Sub(at.Add(time.Minute)) != 24*time.Hour {
		t.Fatalf("Repeated daily schedule: %v", next)
	}
	if err := validateWidgetTriggers(Object{"schedule": []any{Object{"cron": "0 9 * * *", "timezone": "Missing/Zone"}}}); err == nil {
		t.Fatal("Accepted invalid timezone")
	}
}

func widgetTestServer(t testing.TB, manifest Object) (*Server, string) {
	t.Helper()
	app := sdkCacheServer(t)
	root := t.TempDir()
	app.Config.Root = root
	app.Config.Widgets = filepath.Join(root, "widgets")
	app.catalog = &catalog{config: app.Config}
	app.workspace = &Workspace{state: workspaceFile{State: State{Data: newApplicationData("Test")}}}
	app.logs, _ = newLogger(filepath.Join(root, "logs"))
	t.Cleanup(app.logs.close)
	directory := filepath.Join(app.Config.Widgets, "example")
	if err := writePrivate(filepath.Join(directory, "widget.json"), manifest); err != nil {
		t.Fatal(err)
	}
	if err := writePrivate(filepath.Join(directory, "data.json"), Object{"items": []any{Object{"title": "First", "url": "/first"}}}); err != nil {
		t.Fatal(err)
	}
	app.widgets = newWidgets(app)
	if err := app.widgets.Refresh(t.Context()); err != nil {
		t.Fatal(err)
	}
	return app, directory
}
func dataWidget(on Object) Object {
	return Object{"title": "Example", "on": on, "loader": Object{"type": "history", "queries": Object{"feed": Object{"type": "file", "path": "data.json"}}}}
}
func TestWidgetExplicitCapabilitiesAndManualRefresh(t *testing.T) {
	app, directory := widgetTestServer(t, dataWidget(Object{}))
	if len(app.widgets.targets()) != 0 {
		t.Fatal("Manual-only widget entered background scheduling")
	}
	entries := app.widgets.Entries()
	if len(entries) != 1 || entries[0]["view"] != nil || entries[0]["url"] != nil || entries[0]["hasData"] != true {
		t.Fatalf("Data-only widget missing from catalog: %v", entries)
	}
	if _, err := app.widgets.execute(t.Context(), widgetDataRequest{widgetID: "example", trigger: "visible"}); err == nil {
		t.Fatal("Manual widget executed on visibility")
	}
	events, cancel := app.events.subscribe()
	defer cancel()
	if _, err := app.widgets.execute(t.Context(), widgetDataRequest{widgetID: "example"}); err != nil {
		t.Fatal(err)
	}
	select {
	case event := <-events:
		if event.Name != "widget.changed" {
			t.Fatal(event.Name)
		}
	default:
		t.Fatal("No result update")
	}
	saved, err := app.widgets.execute(t.Context(), widgetDataRequest{widgetID: "example", snapshot: true})
	if err != nil || !strings.Contains(string(raw(saved)), "First") {
		t.Fatalf("Snapshot: %v %s", err, raw(saved))
	}
	if err := writePrivate(filepath.Join(directory, "data.json"), Object{"items": []any{Object{"title": "Second"}}}); err != nil {
		t.Fatal(err)
	}
	debug, err := app.dispatch(t.Context(), "widget.debug", Object{"widgetId": "example"})
	if err != nil || !strings.Contains(string(raw(debug)), "Second") {
		t.Fatalf("Debug used stale data: %v %s", err, raw(debug))
	}
	select {
	case event := <-events:
		t.Fatalf("Unexpected debug event: %s", event.Name)
	default:
	}
	after, err := app.widgets.execute(t.Context(), widgetDataRequest{widgetID: "example", snapshot: true})
	if err != nil || canonical(after) != canonical(saved) {
		t.Fatalf("Debug replaced the saved snapshot: %v %s", err, raw(after))
	}
	result, err := app.widgets.execute(t.Context(), widgetDataRequest{widgetID: "example"})
	if err != nil || !strings.Contains(string(raw(result)), "Second") {
		t.Fatalf("Manual refresh: %v %s", err, raw(result))
	}
	if err := writePrivate(filepath.Join(directory, "widget.json"), Object{"title": "Empty"}); err != nil {
		t.Fatal(err)
	}
	if _, err := app.widgets.manifest(directory); err == nil {
		t.Fatal("Accepted widget without data or view")
	}
	if err := writePrivate(filepath.Join(directory, "view.js"), "export {}"); err != nil {
		t.Fatal(err)
	}
	if err := writePrivate(filepath.Join(directory, "widget.json"), Object{"title": "View", "view": Object{"entry": "view.js"}}); err != nil {
		t.Fatal(err)
	}
	if err := app.widgets.Refresh(t.Context()); err != nil {
		t.Fatal(err)
	}
	if entries := app.widgets.Entries(); len(entries) != 1 || entries[0]["hasData"] != false || entries[0]["url"] != "/widgets/example/index.html" {
		t.Fatalf("View-only catalog: %v", entries)
	}
	if _, exists := app.widgets.Entries()[0]["on"]; exists {
		t.Fatal("View-only catalog entry contains on")
	}
	if _, err := app.widgets.execute(t.Context(), widgetDataRequest{widgetID: "example"}); err == nil {
		t.Fatal("View-only widget executed a data refresh")
	}
	if saved, err := app.widgets.execute(t.Context(), widgetDataRequest{widgetID: "example", snapshot: true}); err != nil || saved != nil {
		t.Fatalf("View-only widget has a data snapshot: %v %v", saved, err)
	}
	if len(app.widgets.targets()) != 0 {
		t.Fatal("View-only widget created data work")
	}
	manifest, err := app.widgets.manifest(directory)
	if err != nil || manifest["on"] != nil || manifest["loader"] != nil {
		t.Fatalf("View-only widget acquired data configuration: %v %v", manifest, err)
	}
	if err := writePrivate(filepath.Join(directory, "widget.json"), Object{"title": "View", "view": Object{"entry": "view.js"}, "on": Object{}}); err != nil {
		t.Fatal(err)
	}
	if _, err := app.widgets.manifest(directory); err == nil {
		t.Fatal("View-only widget accepted data refresh triggers")
	}

}
func TestWidgetBackgroundScheduleAndChangeCoalescing(t *testing.T) {
	app, _ := widgetTestServer(t, dataWidget(Object{"schedule": []any{Object{"cron": "* * * * *", "timezone": "UTC"}}, "data_changed": Object{"cards": []any{"card"}}}))
	data := &app.workspace.state.Data
	data.LiveCards["card"] = Card{FeedID: "example:feed", HistoryScopeID: "scope"}
	boardID := data.BoardOrder[0]
	board := data.Boards[boardID]
	board.Now.LiveCards = []string{"card"}
	data.Boards[boardID] = board
	scheduler := &widgetScheduler{widgets: app.widgets, changed: map[string]bool{}, jobs: map[string]*widgetJob{}, completed: make(chan string, 4)}
	at := time.Date(2026, 11, 11, 12, 0, 0, 0, time.UTC)
	scheduler.tick(at)
	if len(scheduler.jobs) != 1 {
		t.Fatal("Data-only widget has no background target")
	}
	scheduler.tick(at.Add(60 * time.Second))
	complete := func() {
		t.Helper()
		select {
		case key := <-scheduler.completed:
			scheduler.jobs[key].active = false
		case <-time.After(3 * time.Second):
			t.Fatal("Background execution did not finish")
		}
		scheduler.workers.Wait()
	}
	complete()
	if saved, err := app.widgets.execute(context.Background(), widgetDataRequest{widgetID: "example", cardIDs: []string{"card"}, snapshot: true}); err != nil || saved == nil {
		t.Fatalf("Background result: %v %v", saved, err)
	}
	scheduler.dataChanged("other")
	scheduler.tick(at.Add(61 * time.Second))
	if len(scheduler.completed) != 0 {
		t.Fatal("Unrelated data triggered widget")
	}
	scheduler.dataChanged("card")
	scheduler.dataChanged("card")
	scheduler.tick(at.Add(62 * time.Second))
	complete()
	scheduler.tick(at.Add(63 * time.Second))
	for _, job := range scheduler.jobs {
		if job.active || job.pending != "" {
			t.Fatal("Duplicate data event was not coalesced")
		}
	}
}

func TestWidgetDataChangeDuringForegroundRun(t *testing.T) {
	for _, test := range []struct {
		name, trigger string
		change, fail  bool
	}{
		{"manual", "manual", true, false},
		{"visible", "visible", true, false},
		{"failed manual", "manual", true, true},
		{"same observation", "manual", false, false},
	} {
		t.Run(test.name, func(t *testing.T) {
			ctx := t.Context()
			manifest := dataWidget(Object{"visible": Object{}, "data_changed": Object{"cards": []any{"card"}}})
			app, directory := widgetTestServer(t, manifest)
			card := Card{FeedID: "test:feed", HistoryScopeID: "scope", CreatedAt: 1, Patch: Object{}}
			app.workspace.state.Data.LiveCards["card"] = card
			commit := func(at int64, title string) {
				t.Helper()
				load := Load{Params: Object{}, FetchedAt: at, LoadedAt: at, Result: FeedResult{Feed: Object{"id": card.FeedID, "version": 1}, Items: []json.RawMessage{raw(Object{"url": "https://example.test/item", "title": []any{title}, "publishedAt": at})}}}
				if _, _, err := app.database.retainContext(ctx, card.HistoryScopeID, load, &cardProjection{id: "card", createdAt: card.CreatedAt, value: raw(cardSnapshot{Load: load})}); err != nil {
					t.Fatal(err)
				}
			}
			commit(1, "First")
			resources, err := filepath.Abs("../../dist")
			if err != nil {
				t.Fatal(err)
			}
			app.engine = script.New(resources)
			t.Cleanup(app.engine.Close)
			if err := writePrivateBytes(filepath.Join(directory, "data.js"), []byte(`export const load = async (_, { queries, event, fetch }) => {
				const response = await fetch("https://widget.test/" + event.name,{retry:0});
				if (!response.ok) throw new Error("failed foreground run");
				return queries;
			}`)); err != nil {
				t.Fatal(err)
			}
			manifest["network"] = []any{Object{"host": "widget.test"}}
			manifest["loader"] = Object{"type": "custom", "queries": Object{"feed": Object{"type": "latest"}}, "load": "./data.js#load"}
			if err := writePrivate(filepath.Join(directory, "widget.json"), manifest); err != nil {
				t.Fatal(err)
			}
			if err := app.widgets.Refresh(ctx); err != nil {
				t.Fatal(err)
			}
			started, release := make(chan struct{}), make(chan struct{})
			resume := sync.OnceFunc(func() { close(release) })
			var runs atomic.Int32
			app.httpClient = &http.Client{Transport: requestRoundTripper(func(r *http.Request) (*http.Response, error) {
				status := http.StatusOK
				if runs.Add(1) == 1 {
					close(started)
					<-release
					if test.fail {
						status = http.StatusServiceUnavailable
					}
				}
				return &http.Response{StatusCode: status, Header: http.Header{}, Body: http.NoBody, Request: r}, nil
			})}
			scheduler := &widgetScheduler{widgets: app.widgets, changed: map[string]bool{}, jobs: map[string]*widgetJob{}, completed: make(chan string, 4)}
			defer func() { resume(); scheduler.workers.Wait(); app.widgets.running.wait() }()
			finished := make(chan error, 1)
			go func() {
				_, err := app.widgets.execute(ctx, widgetDataRequest{widgetID: "example", cardIDs: []string{"card"}, trigger: test.trigger})
				finished <- err
			}()
			select {
			case <-started:
			case err := <-finished:
				t.Fatalf("Foreground run did not reach the script: %v", err)
			case <-time.After(5 * time.Second):
				t.Fatal("Foreground run did not start")
			}
			app.widgets.running.mu.Lock()
			var flight string
			for flight = range app.widgets.running.pending {
				break
			}
			app.widgets.running.mu.Unlock()
			wantTitle, wantRuns := "First", int32(1)
			if test.change {
				commit(2, "Second")
				wantTitle, wantRuns = "Second", 2
			}
			scheduler.dataChanged("card")
			scheduler.tick(time.Now())
			waitForSharedWaiters(t, &app.widgets.running, flight, 2)
			resume()
			if err := <-finished; (err != nil) != test.fail {
				t.Fatalf("Foreground result: %v", err)
			}
			scheduler.workers.Wait()
			snapshot, err := app.widgets.execute(ctx, widgetDataRequest{widgetID: "example", cardIDs: []string{"card"}, snapshot: true})
			pending, pendingErr := app.widgets.pendingDataChanges(ctx)
			if err != nil || pendingErr != nil || !strings.Contains(string(raw(snapshot)), wantTitle) || len(pending) > 0 || runs.Load() != wantRuns {
				t.Fatalf("runs=%d want=%d pending=%v err=%v snapshot=%s err=%v", runs.Load(), wantRuns, pending, pendingErr, raw(snapshot), err)
			}
		})
	}
}

func TestWidgetTargetsFollowWorkspaceAndDefinitionRevisions(t *testing.T) {
	app, directory := widgetTestServer(t, dataWidget(Object{"data_changed": Object{}}))
	if targets := app.widgets.targets(); len(targets) != 1 || len(targets[0].cards) != 0 {
		t.Fatal("Unexpected initial background target", targets)
	}
	app.workspace.mu.Lock()
	data := &app.workspace.state.Data
	data.LiveCards["card"] = Card{FeedID: "example:feed", HistoryScopeID: "scope"}
	boardID := data.BoardOrder[0]
	board := data.Boards[boardID]
	board.Now.LiveCards = []string{"card"}
	board.Next.LiveWidgets = []string{"instance"}
	data.Boards[boardID] = board
	data.LiveWidgets["instance"] = Widget{WidgetID: "example"}
	app.workspace.state.Revision++
	app.workspace.mu.Unlock()
	if targets := app.widgets.targets(); len(targets) != 1 || len(targets[0].cards) != 1 || targets[0].cards[0] != "card" {
		t.Fatal("Workspace change did not update the Widget scope", targets)
	}
	if err := writePrivate(filepath.Join(directory, "widget.json"), dataWidget(Object{})); err != nil {
		t.Fatal(err)
	}
	if err := app.widgets.Refresh(t.Context()); err != nil {
		t.Fatal(err)
	}
	if targets := app.widgets.targets(); len(targets) != 0 {
		t.Fatal("Definition change retained a background job", targets)
	}
}

func TestWidgetDataChangesIgnoreIdenticalObservations(t *testing.T) {
	app := sdkCacheServer(t)
	load := Load{Params: Object{}, FetchedAt: 1000, Result: FeedResult{Feed: Object{"id": "example:feed", "version": 1, "metadata": Object{"type": "ranking"}}, Items: []json.RawMessage{raw(Object{"url": "https://example.test/1", "title": "First", "stats": Object{"score": 1}})}}}
	for index, want := range []bool{true, false, true} {
		load.FetchedAt = int64(1000 + index)
		if index == 2 {
			load.Result.Items[0] = raw(Object{"url": "https://example.test/1", "title": "First", "stats": Object{"score": 2}})
		}
		_, changed, err := app.database.retainContext(t.Context(), "scope", load, nil)
		if err != nil || changed != want {
			t.Fatalf("Observation %d change=%v want=%v err=%v", index, changed, want, err)
		}
	}
	var count int
	if err := app.database.history.QueryRow("SELECT count(*) FROM history_observations").Scan(&count); err != nil || count != 3 {
		t.Fatalf("Identical observation was not retained: %d %v", count, err)
	}
}

func TestWidgetCronBoundariesAndTimezones(t *testing.T) {
	for _, fixture := range []struct{ expression, zone, after, want string }{
		{"0 * * * *", "Asia/Shanghai", "2026-11-11T15:59:59Z", "2026-11-11T16:00:00Z"},
		{"0 * * * *", "Asia/Shanghai", "2026-11-11T16:00:00Z", "2026-11-11T17:00:00Z"},
		{"0 * * * *", "Asia/Kathmandu", "2026-11-11T00:05:00Z", "2026-11-11T00:15:00Z"},
		{"0 * * * *", "America/New_York", "2026-03-08T06:30:00Z", "2026-03-08T07:00:00Z"},
		{"0 * * * *", "America/New_York", "2026-11-01T05:30:00Z", "2026-11-01T06:00:00Z"},
		{"*/15 9-17 * * 1-5", "Asia/Shanghai", "2026-11-13T09:45:00Z", "2026-11-16T01:00:00Z"},
	} {
		after, _ := time.Parse(time.RFC3339, fixture.after)
		want, _ := time.Parse(time.RFC3339, fixture.want)
		next := nextWidgetSchedule(Object{"cron": fixture.expression, "timezone": fixture.zone}, after)
		if !next.Equal(want) {
			t.Fatalf("%s (%s) after %s: %s, want %s", fixture.expression, fixture.zone, after, next, want)
		}
	}
	for _, expression := range []string{"0 0 * * * *", "@hourly", "@every 1h", "60 * * * *", "0 0 31 2 *", "*/0 * * * *", "CRON_TZ=UTC 0 * * * *"} {
		if err := validateWidgetTriggers(Object{"schedule": []any{Object{"cron": expression, "timezone": "Asia/Shanghai"}}}); err == nil {
			t.Fatalf("Accepted invalid cron %q", expression)
		}
	}
}

func TestWidgetBackgroundFailureWithoutSnapshot(t *testing.T) {
	app, directory := widgetTestServer(t, dataWidget(Object{"schedule": []any{Object{"cron": "0 * * * *", "timezone": "UTC"}}}))
	read := func() (any, error) {
		return app.dispatch(t.Context(), "widget.readSnapshot", Object{"widgetId": "example"})
	}
	if result, err := read(); err != nil || result != nil {
		t.Fatalf("expected no saved result, got %v %v", result, err)
	}
	if err := writePrivate(filepath.Join(directory, "data.json"), Object{"items": "invalid"}); err != nil {
		t.Fatal(err)
	}
	if _, err := app.widgets.execute(t.Context(), widgetDataRequest{widgetID: "example", trigger: "schedule"}); err == nil {
		t.Fatal("invalid data succeeded")
	}
	if _, err := read(); err == nil || errorValue(err).Code != "WIDGET_REFRESH_FAILED" {
		t.Fatalf("missing background failure: %v", err)
	}
}

func TestWidgetBackgroundFailureRetainsSnapshotUntilRecovery(t *testing.T) {
	app, directory := widgetTestServer(t, dataWidget(Object{"schedule": []any{Object{"cron": "0 * * * *", "timezone": "UTC"}}}))
	run := func(snapshot bool, trigger string) (any, error) {
		return app.widgets.execute(t.Context(), widgetDataRequest{widgetID: "example", snapshot: snapshot, trigger: trigger})
	}
	first, err := run(false, "manual")
	if err != nil || object(first)["refreshed"] != true {
		t.Fatalf("expected a fresh result: %v %v", first, err)
	}
	events, unsubscribe := app.events.subscribe()
	defer unsubscribe()
	checkUpdate := func() {
		t.Helper()
		select {
		case event := <-events:
			if event.Name != "widget.changed" || canonical(event.Payload) != canonical(Object{"widgetId": "example", "inputKey": widgetInputKey([]string{}, Object{}, "")}) {
				t.Fatalf("Unexpected status event: %v", event)
			}
		default:
			t.Fatal("Missing status event")
		}
	}
	path := filepath.Join(directory, "data.json")
	if err := writePrivate(path, Object{"items": "invalid"}); err != nil {
		t.Fatal(err)
	}
	if _, err := run(false, "schedule"); err == nil {
		t.Fatal("invalid data succeeded")
	}
	checkUpdate()
	saved, err := run(true, "")
	want := clone(object(first))
	want["refreshed"], want["refreshError"] = false, "WIDGET_REFRESH_FAILED"
	if err != nil || canonical(saved) != canonical(want) {
		t.Fatalf("missing retained content or failure status: %s %v", raw(saved), err)
	}
	if err := writePrivate(path, Object{"items": []any{Object{"title": "Recovered"}}}); err != nil {
		t.Fatal(err)
	}
	recovered, err := run(false, "manual")
	if err != nil || object(recovered)["refreshError"] != nil || !strings.Contains(string(raw(recovered)), "Recovered") {
		t.Fatalf("manual refresh did not recover: %s %v", raw(recovered), err)
	}
	checkUpdate()
	saved, err = run(true, "")
	if err != nil || !matchesWidgetSnapshot(recovered, saved) {
		t.Fatalf("failure was not cleared: %s %v", raw(saved), err)
	}
}
