package app

import (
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
	st.preview.Set(&storagePreview{
		History:  map[string]int64{"7": 900, "30": 842},
		Read:     map[string]int64{"30": 18},
		Requests: 108,
		Sources:  map[string]map[string]int64{"first": {"all": 700, "30": 642}, "second": {"all": 200, "30": 200}},
	})
	tester.Frame()
	tester.Advance(time.Second)
	if !tester.HasText("1.26 GiB") || !tester.HasText("256.0 MiB") {
		t.Fatal("missing usage")
	}
	if err := tester.Click(settingsText("storageManage")); err != nil {
		t.Fatal(err)
	}
	tester.Frame()
	tester.Advance(time.Second)

	if !tester.HasText(locales.StorageSelected("950")) {
		t.Fatal("missing default selection")
	}
	if err := tester.Click(settingsText("storageReadOption")); err != nil {
		t.Fatal(err)
	}
	tester.Frame()
	tester.Advance(time.Second)

	if !tester.HasText(locales.StorageSelected("968")) {
		t.Fatal("read selection not reflected")
	}
	if err := tester.Click(settingsText("storage7")); err != nil {
		t.Fatal(err)
	}
	tester.Frame()
	if !tester.HasText(locales.StorageSelected("1008")) {
		t.Fatal("period not reflected")
	}
	if err := tester.Click(settingsText("storageRequestsOption")); err != nil {
		t.Fatal(err)
	}
	tester.Frame()
	if !tester.HasText(locales.StorageSelected("900")) {
		t.Fatal("cache selection not reflected")
	}
	tester.Scroll(ui.Point{X: 400, Y: 400}, 0, 395)
	tester.Advance(time.Second)
	if !tester.HasText("first") {
		t.Fatal("source details missing")
	}
}
