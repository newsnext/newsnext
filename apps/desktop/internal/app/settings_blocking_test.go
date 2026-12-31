package app

import (
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"
	"time"

	"github.com/MoeForge/moego/json"
	"github.com/egoist/mygo/ui"
)

func TestBlockTargets(t *testing.T) {
	var state settingsSnapshot
	if err := json.Unmarshal([]byte(`{"data":{
		"boardOrder":["main"],"boards":{"main":{"name":"News","nowLayer":{"liveCards":["one","two","three"]}}},
		"liveCards":{
			"one":{"feedId":"daily:hot","source":{"title":"Daily"},"patch":{"metadata":{"title":[{"name":"My"},"News"]}}},
			"two":{"feedId":"daily:hot","source":{"title":"Daily"}},
			"three":{"feedId":"daily:recent","source":{"title":"Daily"},"metadata":{"title":["Latest"]}}
		}
	}}`), &state); err != nil {
		t.Fatal(err)
	}
	targets := blockTargets(state, map[string]string{"one": "Hot", "two": "Hot"})
	if len(targets["source"]) != 1 || len(targets["feed"]) != 2 || targets["feed"][0].value != "daily:hot" || targets["source"][0].value != "daily" {
		t.Fatal("scope identities", targets)
	}
	if !slices.Equal(targets["liveCard"], []settingsChoice{
		{"one", "My · News · News", false},
		{"two", "Hot · News", false},
		{"three", "Latest · News", false},
	}) {
		t.Fatal("card labels", targets)
	}
	duplicates := blockTargets(state, map[string]string{"two": "Hot", "three": "Hot"})["liveCard"]
	if duplicates[1].label != "Hot · News #2" || duplicates[2].label != "Hot · News #3" {
		t.Fatal("cannot distinguish cards with matching titles", duplicates)
	}
}

func TestNativeBlockRules(t *testing.T) {
	app := settingsTest(t)
	app.settingsTab = "blocking"
	app.iconColor = "red"
	app.settingsLoaded.Set(true)
	var initial settingsSnapshot
	if err := json.Unmarshal([]byte(`{"data":{
		"boardOrder":["main"],"boards":{"main":{"name":"News","nowLayer":{"liveCards":["one"]}}},
		"liveCards":{"one":{"feedId":"daily:hot","source":{"title":"Daily"}}}
	}}`), &initial); err != nil {
		t.Fatal(err)
	}
	initial.Settings.Appearance.AppIconColor = "red"
	app.settingsSnapshot.Set(initial)
	settings := newNativeSettings(app)
	app.settings = settings
	settings.ctx = t.Context()
	callbacks := make(chan func(), 1)
	previous := settingsMain
	settingsMain = func(fn func()) { callbacks <- fn }
	defer func() { settingsMain = previous }()
	var revision uint64
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var request struct {
			Method string `json:"method"`
			Params struct {
				Patch struct {
					General struct {
						Rules []blockRule `json:"blockRules"`
					} `json:"general"`
				} `json:"patch"`
			} `json:"params"`
		}
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
			t.Error(err)
			return
		}
		if request.Method == "liveCard.readSummaries" {
			w.Write([]byte(`{"result":[{"cardId":"one","metadata":{"title":["Trending"]}}]}`))
			return
		}
		if request.Method != "app.patchSettings" || request.Params.Patch.General.Rules == nil {
			t.Error("invalid settings request", request)
			http.Error(w, "bad request", 400)
			return
		}
		revision++
		var state settingsSnapshot
		state.Revision = revision
		state.Settings.Appearance.AppIconColor = "red"
		state.Settings.General.BlockRules = request.Params.Patch.General.Rules
		json.NewEncoder(w).Encode(settingsObject{"result": state})
	}))
	defer server.Close()
	rpc := nativeRPC{backend: server.URL}
	settings.rpc.Set(rpc)
	app.connections = &nativeConnectionsSession{hasSnapshot: true, rpc: rpc}
	tester := ui.NewTester(settings.view, 720, 420)
	defer tester.Close()
	tester.SetLocale("en")
	defer tester.SetLocale("")
	settle := func() {
		tester.Frame()
		tester.Advance(settingsControlTransition.Duration)
		tester.Frame()
	}
	clickLabel := func(label string) {
		t.Helper()
		if err := tester.Click(label); err != nil {
			t.Fatal(label, err, tester.Texts())
		}
		settle()
	}
	click := func(key string) {
		t.Helper()
		clickLabel(settingsText(key))
	}
	edit := func(text string) {
		t.Helper()
		clickLabel(settingsText("blockEdit") + " · " + text)
	}
	check := func(want ...blockRule) {
		t.Helper()
		select {
		case done := <-callbacks:
			done()
		case <-time.After(2 * time.Second):
			t.Fatal("settings request missing")
		}
		settle()
		if got := app.settingsSnapshot.Peek().Settings.General.BlockRules; !slices.Equal(got, want) || settings.error.Peek() != "" {
			t.Fatal("unexpected rules", got, settings.error.Peek())
		}
	}
	settle()
	if !tester.HasText(settingsText("blockScope")) {
		t.Fatal("the first rule should open automatically")
	}
	tester.Type("  Sale  ")
	click("blockGlobal")
	click("blockCardTitle")
	contains, ok := tester.AccessByRole(ui.RoleTextField, settingsText("blockContains"))
	if !ok {
		t.Fatal("missing card title field")
	}
	tester.ClickAt(contains.Bounds.Center())
	tester.Type("  Science  ")
	click("blockTitle")
	click("blockContent")
	click("blockSave")
	rule := blockRule{Scope: "cardTitle", Target: "Science", Field: "content", Text: "Sale"}
	check(rule)
	if tester.HasText(settingsText("blockScope")) || tester.HasText(settingsText("blockRemove")) {
		t.Fatal("saving should collapse the editor")
	}
	edit("Sale")
	tester.Type("Another")
	if !tester.HasText("Another") {
		t.Fatal("editing should select the keyword", tester.Texts())
	}
	click("cancel")
	edit("Sale")
	click("blockContent")
	click("blockAllText")
	click("blockSave")
	rule.Field = "all"
	check(rule)
	click("blockAdd")
	tester.Type("News")
	click("blockGlobal")
	click("blockCard")
	click("blockChoose")
	for end := time.Now().Add(2 * time.Second); !tester.HasText("Trending · News") && time.Now().Before(end); {
		time.Sleep(time.Millisecond)
		tester.Frame()
	}
	clickLabel("Trending · News")
	click("blockSave")
	cardRule := blockRule{Scope: "liveCard", Target: "one", Field: "title", Text: "News"}
	check(rule, cardRule)
	edit("Sale")
	edit("News")
	if tester.HasText(settingsText("blockContains")) || !tester.HasText(settingsText("blockRemove")) {
		t.Fatal("only one rule should remain expanded", tester.Texts())
	}
	click("blockAdd")
	if tester.HasText(settingsText("blockRemove")) || !tester.HasText(settingsText("blockGlobal")) {
		t.Fatal("adding should close the existing editor", tester.Texts())
	}
	tester.Type("news")
	click("blockGlobal")
	click("blockCard")
	click("blockChoose")
	clickLabel("Trending · News")
	if !tester.HasText(settingsText("blockDuplicate")) {
		t.Fatal("duplicate not reported", tester.Texts())
	}
	edit("News")
	if tester.HasText(settingsText("blockDuplicate")) {
		t.Fatal("opening a rule should close the add panel")
	}
	click("blockRemove")
	tester.Advance(time.Second)
	click("blockConfirm")
	check(rule)
	edit("Sale")
	edit("Sale")
	if tester.HasText(settingsText("blockScope")) {
		t.Fatal("clicking a rule twice should collapse it")
	}
	edit("Sale")
	click("blockRemove")
	tester.Advance(time.Second)
	click("blockConfirm")
	check()
	if !tester.HasText(settingsText("blockGlobal")) {
		t.Fatal("removing the last rule should show the empty form")
	}
	invalid := func(key string) {
		t.Helper()
		button, ok := tester.AccessByRole(ui.RoleButton, settingsText("blockSave"))
		if !ok || !button.Disabled || !tester.HasText(settingsText(key)) {
			t.Fatal("invalid pattern should prevent saving", key, tester.Texts())
		}
	}
	tester.Type("(")
	click("blockTextRegex")
	invalid("blockInvalidRegex")
	click("blockTextRegex")
	click("blockSave")
	literal := blockRule{Scope: "all", Field: "title", Text: "("}
	check(literal)
	edit("(")
	tester.Type(`^sale\d+$`)
	click("blockTextRegex")
	click("blockGlobal")
	click("blockCardTitle")
	contains, ok = tester.AccessByRole(ui.RoleTextField, settingsText("blockContains"))
	if !ok {
		t.Fatal("missing title filter")
	}
	tester.ClickAt(contains.Bounds.Center())
	tester.Type("[")
	click("blockTargetRegex")
	invalid("blockInvalidTargetRegex")
	title, ok := tester.AccessByRole(ui.RoleTextField, settingsText("blockTitleMatches"))
	if !ok {
		t.Fatal("missing title pattern")
	}
	tester.ClickAt(title.Bounds.Center())
	tester.Type("AB]")
	click("blockSave")
	pattern := blockRule{Scope: "cardTitle", Target: "[AB]", TargetRegex: true, Field: "title", Text: `^sale\d+$`, Regex: true}
	check(pattern)
	edit(pattern.Text)
	for _, key := range []string{"blockTextRegex", "blockTargetRegex"} {
		if toggle, ok := tester.AccessByRole(ui.RoleSwitch, settingsText(key)); !ok || !toggle.Checked {
			t.Fatal("missing saved regex mode", key)
		}
	}
	click("blockCardTitle")
	click("blockGlobal")
	click("blockSave")
	pattern.Scope, pattern.Target, pattern.TargetRegex = "all", "", false
	check(pattern)
	if untracked, writes, effects := tester.Untracked(), tester.OwnedWrites(), tester.StaticEffects(); len(untracked)+len(writes)+len(effects) > 0 {
		t.Fatalf("unexpected reactive diagnostics: %v %v %v", untracked, writes, effects)
	}
}
