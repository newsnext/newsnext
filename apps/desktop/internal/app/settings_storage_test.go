package app

import (
	"bytes"
	"testing"
	"time"

	"github.com/egoist/mygo/ui"
	"newsnext/desktop/internal/app/locales"
)

func TestSettingsStorage(t *testing.T) {
	a := settingsTest(t)
	settings := newNativeSettings(a)
	a.settings = settings
	a.settingsLoaded.Set(true)
	settings.rpc.Set(nativeRPC{backend: "test"})
	settings.tab.Set(settingsTabIndex("data"))
	tester := ui.NewTester(settings.view, 720, 560)
	defer tester.Close()
	tester.SetLocale("zh-Hans")
	defer tester.SetLocale("")
	st := &settings.storage
	st.usage.Set(storageUsage{History: 1024 << 20, Cache: 2 << 20, Workspace: 64 << 10, Sidecars: 6 << 20, Free: 256 << 20})
	p := &storagePreview{
		Read: map[string]int64{"30": 18}, Requests: 108,
		Titles:     map[string]string{"first": "知乎", "first:hot": "热榜", "first:news": "推荐", "second": "少数派"},
		CardTitles: map[string][]string{"streamA": {"我的热榜"}, "streamB": {"科技动态", "每日精选"}, "streamC": {"推荐"}},
		FeedIDs:    map[string]string{"streamA": "first:hot", "streamB": "first:hot", "streamC": "second:feed"},
		Streams:    map[string]map[string]int64{"streamA": {"all": 600 << 20, "30": 300 << 20, "7": 350 << 20, "custom": 1 << 20}, "streamB": {"all": 100 << 20, "30": 42 << 20, "7": 50 << 20}, "streamC": {"all": 200 << 20, "30": 20 << 20, "7": 100 << 20}},
	}
	for i, name := range []string{"GitHub", "V2EX", "微博", "Hacker News", "财联社", "The Verge", "Product Hunt", "IT之家"} {
		p.CardTitles["key-"+name] = []string{name}
		p.FeedIDs["key-"+name] = name + ":feed"
		p.Streams["key-"+name] = map[string]int64{"all": int64(90-i*8) << 20}
	}
	p.MissingSources = map[string]bool{"lost": true}
	p.HistoryTitles = map[string]string{"old": "昨日热榜", "gone": "旧版热门"}
	p.FeedIDs["old"] = "first:hot"
	p.FeedIDs["gone"] = "lost:hot"
	p.FeedIDs["active"] = "lost:news"
	p.CardTitles["active"] = []string{"财经快讯"}
	p.Streams["old"] = map[string]int64{"all": 48 << 20}
	p.Streams["gone"] = map[string]int64{"all": 12 << 20}
	p.Streams["active"] = map[string]int64{"all": 4 << 20}
	p.RemovedFeeds = map[string]bool{"first:legacy": true}
	p.FeedIDs["legacy"] = "first:legacy"
	p.Streams["legacy"] = map[string]int64{"all": 9 << 20}
	p.prepare(nil, "all")
	st.preview.Set(p)
	click := func(label string) {
		t.Helper()
		if err := tester.Click(label); err != nil {
			t.Fatal(err)
		}
		tester.Frame()
		tester.Advance(time.Second)
	}
	tester.Frame()
	tester.Advance(time.Second)
	if !tester.HasText("1.26 GiB") {
		t.Fatal("missing usage")
	}
	usage := st.usage.Peek()
	usage.Retention = storageRetention{History: "30", Read: "180", Detached: "3", Missing: "forever"}
	st.usage.Set(usage)
	tester.Frame()
	if !tester.HasText(locales.StorageRuleCount("2")) || !tester.HasText(retentionLabel("180")) || tester.HasText(settingsText("storageUnlinkedRule")) {
		t.Fatal("overview should only show base periods and rule count")
	}
	click(settingsText("storageRules"))
	if !tester.HasText(settingsText("storageUnlinkedRule")) || !tester.HasText(retentionLabel("3")) || !tester.HasText(retentionLabel("forever")) || !tester.HasText(settingsText("storageRemovedFeed")) || !tester.HasText(settingsText("storageDefault")+" · "+retentionLabel("30")) {
		t.Fatal("missing inline rules")
	}
	click(settingsText("storageRemovedFeed"))
	for _, days := range retentionPeriods {
		if !tester.HasText(retentionLabel(days)) {
			t.Fatalf("missing period %s", days)
		}
	}
	tester.Key(0, ui.KeyEscape)
	tester.Frame()
	click(settingsText("storageUnlinkedRule"))
	if !tester.HasText(locales.StorageResetPeriod(retentionLabel("30"))) {
		t.Fatal("missing reset to default")
	}
	tester.Key(0, ui.KeyEscape)
	tester.Frame()
	all := usage
	all.Retention.Removed = "14"
	st.usage.Set(all)
	tester.Frame()
	if !tester.HasText(locales.StorageRuleCount("3")) || !tester.HasText(retentionLabel("14")) {
		t.Fatal("no unused categories remain")
	}
	st.usage.Set(usage)
	tester.Frame()
	if !tester.HasText(settingsText("storageDefault")+" · "+retentionLabel("30")) || tester.HasText(retentionLabel("14")) {
		t.Fatal("removed category should be available again")
	}
	click(settingsText("storageRules"))
	if st.usage.Peek().Retention != usage.Retention {
		t.Fatal("navigation changed a rule")
	}
	click(settingsText("storageManage"))
	checkSettingsTitleHelp(t, tester, "storageRange", settingsText("storageExplain"))
	if !tester.HasText(settingsText("storagePickHistory")) {
		t.Fatal("selection must be explicit")
	}
	if len(p.groups[detachedHistory]) != 1 || len(p.groups[missingHistory]) != 2 || len(p.groups[removedHistory]) != 1 || len(p.groups["first"]) != 2 {
		t.Fatal("streams assigned more than once")
	}
	click(locales.StorageSelect(settingsText("storageDetached")))
	if ids, _ := p.selection("", "all"); len(ids) != 1 || ids[0] != "old" {
		t.Fatal(ids)
	}
	click(locales.StorageSelect(settingsText("storageDetached")))
	click(locales.StorageSelect(settingsText("storageMissing")))
	if ids, _ := p.selection("", "all"); len(ids) != 2 || ids[0] != "gone" || ids[1] != "active" {
		t.Fatal(ids)
	}
	click(locales.StorageSelect(settingsText("storageMissing")))
	click(settingsText("storageRemovedFeed"))
	checkSettingsTitleHelp(t, tester, "storageRange", settingsText("storageRemovedHelp"))
	if !tester.HasText("first:legacy · " + settingsText("storageUnlinked")) {
		t.Fatal("removed Feed entry")
	}
	click(settingsText("storageSelectAll"))
	if ids, _ := p.selection(removedHistory, "all"); len(ids) != 1 || ids[0] != "legacy" {
		t.Fatal(ids)
	}
	click(settingsText("storageBackSources"))
	click(settingsText("storageDetached"))
	checkSettingsTitleHelp(t, tester, "storageRange", settingsText("storageDetachedHelp"))
	if !tester.HasText("昨日热榜") {
		t.Fatal("missing historic title")
	}
	click(settingsText("storageBackSources"))
	click(settingsText("storageMissing"))
	checkSettingsTitleHelp(t, tester, "storageRange", settingsText("storageMissingHelp"))
	if !tester.HasText("旧版热门") || !tester.HasText("财经快讯") || !tester.HasText("lost:news · "+settingsText("storageLinked")) {
		t.Fatal("missing Source details")
	}
	click("旧版热门")
	if ids, _ := p.selection(missingHistory, "all"); len(ids) != 1 || ids[0] != "gone" {
		t.Fatal(ids)
	}
	click(settingsText("storageBackSources"))
	click("知乎")
	if !tester.HasText("科技动态 · 每日精选") || !tester.HasText(locales.StorageShared("2")) {
		t.Fatal("missing shared names")
	}
	click("我的热榜")
	if sum := st.summary.Peek(); sum.chosen != 1 || sum.count != 2 || sum.selected != 600<<20 {
		t.Fatal(sum)
	}
	if !tester.HasText(settingsText("storageCards") + "  ·  " + settingsText("storageChosen") + " 1 / 2") {
		t.Fatal("missing selection count")
	}

	if ids, _ := p.selection("first", "all"); len(ids) != 1 || ids[0] != "streamA" {
		t.Fatal(ids)
	}
	click(settingsText("storageCustom"))
	if !tester.HasText("1.0 MiB") {
		t.Fatal("custom period")
	}
	start := time.Date(2026, 10, 1, 12, 0, 0, 0, time.Local)
	st.dates.Set(ui.DateRange{Start: start, End: start.AddDate(0, 0, 2)})
	tester.Frame()
	if !tester.HasText("2026-10-01 – 2026-10-03 · " + locales.StorageSelected("1.0 MiB")) {
		t.Fatal("custom date label")
	}
	span := storageDates(st.dates.Peek())
	if span["start"] != time.Date(2026, 10, 1, 0, 0, 0, 0, time.Local).UnixMilli() || span["end"] != time.Date(2026, 10, 4, 0, 0, 0, 0, time.Local).UnixMilli() {
		t.Fatal(span)
	}
	click(settingsText("storageBackSources"))
	click(settingsText("storage30"))
	click(locales.StorageSelect("知乎"))
	if ids, _ := p.selection("", "30"); len(ids) != 2 || ids[0] != "streamA" || ids[1] != "streamB" {
		t.Fatal(ids)
	}
	if !tester.HasText(storagePeriod(st.period.Peek()) + " · " + locales.StorageSelected("342.0 MiB")) {
		t.Fatal("first source")
	}
	st.feedback.Set("storageDone")
	click(settingsText("storageSelectAll"))
	if st.feedback.Peek() != "" {
		t.Fatal("stale feedback")
	}

	if !tester.HasText(storagePeriod(st.period.Peek()) + " · " + locales.StorageSelected("362.0 MiB")) {
		t.Fatal("both sources")
	}
	click(settingsText("storage7"))
	if !tester.HasText(storagePeriod(st.period.Peek()) + " · " + locales.StorageSelected("500.0 MiB")) {
		t.Fatal("period")
	}
	click(settingsText("storageAll"))
	if !tester.HasText(settingsText("storageAll") + " · " + locales.StorageSelected("900.0 MiB")) {
		t.Fatal("all dates")
	}
	tester.Scroll(ui.Point{X: 400, Y: 400}, 0, 450)
	tester.Advance(time.Second)
	if !tester.HasText(settingsText("storageAll") + " · " + locales.StorageSelected("900.0 MiB")) {
		t.Fatal("missing footer after scroll")
	}
	click(settingsText("storageBack"))
	if !tester.HasText("1.26 GiB") {
		t.Fatal("missing overview")
	}
	if untracked := tester.Untracked(); len(untracked) > 0 {
		t.Errorf("untracked reads: %v", untracked)
	}
	if writes := tester.OwnedWrites(); len(writes) > 0 {
		t.Errorf("writes during reactive computation: %v", writes)
	}
}

// The tester reports the next layout's bounds even when the current frame
// was painted elsewhere. Compare the actual frames around first appearance.
func TestStorageHelpFirstFrame(t *testing.T) {
	a := settingsTest(t)
	settings := newNativeSettings(a)
	a.settings = settings
	a.settingsLoaded.Set(true)
	settings.rpc.Set(nativeRPC{backend: "test"})
	settings.tab.Set(settingsTabIndex("data"))
	tester := ui.NewTester(settings.view, 720, 560)
	defer tester.Close()
	tester.SetLocale("zh-Hans")
	defer tester.SetLocale("")
	tester.Advance(time.Second)
	picker, ok := tester.Find(settingsText("storageForever"))
	if !ok {
		t.Fatal("missing retention picker")
	}
	for _, row := range []struct{ title, help string }{
		{"storageReadOption", "storageAutoReadHelp"},
		{"storageHistoryOption", "storageAutoHistoryHelp"},
	} {
		title, ok := tester.Find(settingsText(row.title))
		if !ok {
			t.Fatal(row.title)
		}
		y := title.Y + title.H/2
		// Picker text inset, row gap and half of the information icon slot.
		tester.MoveTo(ui.Point{X: picker.X - settingsControlInset - uiInsetPanel - settingsSegmentRadius, Y: y})
		help := settingsText(row.help)
		var first []byte
		for frame := 0; frame < 60; frame++ {
			tester.Frame()
			if tip, found := tester.Find(help); found {
				if tip.X < title.X+title.W || tip.X+tip.W > picker.X || tip.Y > y || tip.Y+tip.H < y {
					t.Fatalf("%s misplaced %+v", row.title, tip)
				}
				first = tester.Image().Pix
				break
			}
		}
		if first == nil {
			t.Fatalf("no tooltip for %s", row.title)
		}
		tester.Frame()
		shown := tester.Image().Pix
		tester.MoveTo(ui.Point{X: title.X, Y: y})
		tester.Frame()
		hidden := tester.Image().Pix
		if tester.HasText(help) || bytes.Equal(shown, hidden) {
			t.Fatalf("%s did not show and dismiss", row.title)
		}
		if !bytes.Equal(first, hidden) && !bytes.Equal(first, shown) {
			t.Fatalf("%s flashed at a different position", row.title)
		}
	}
}
