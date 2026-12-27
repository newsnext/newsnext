//go:build !windows

package app

import (
	"image/color"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"
	"newsnext/desktop/internal/app/locales"
	"newsnext/server/runtime/browser"
)

func TestBrowserSetup(t *testing.T) {
	resources := t.TempDir()
	if err := os.Mkdir(filepath.Join(resources, "bin"), 0700); err != nil {
		t.Fatal(err)
	}
	root := t.TempDir()
	requests := filepath.Join(resources, "requests")
	t.Setenv("NEWSNEXT_TEST_REQUESTS", requests)
	if err := os.WriteFile(bundledCLI(resources), []byte(`#!/bin/sh
case "$*" in
"install-native-host "*)
    echo "$*" >> "$NEWSNEXT_TEST_REQUESTS"
    if test -e "$NEWSNEXT_TEST_REQUESTS.fail"; then echo "cannot register" >&2; exit 1; fi ;;
*) exit 2 ;;
esac
`), 0755); err != nil {
		t.Fatal(err)
	}
	state := ui.NewStore(settingsConnections{browserLoaded: true})
	var command string
	var params settingsObject
	application := filepath.Join(root, "Example")
	folder := filepath.Join(root, "some folder")
	open := func(opts mygo.OpenDialogOptions) ([]string, error) {
		if opts.Directory {
			return []string{folder}, nil
		}
		return []string{application}, nil
	}
	tester := ui.NewTester(func() {
		ui.ScrollView().Children(func() {
			browserIntegration(root, resources, testBrowserShell{}, open, state.Get, func(method string, input settingsObject) { command, params = method, input })
		})
	}, 518, 420)
	defer tester.Close()
	waitFor := func(label string) {
		t.Helper()
		deadline := time.Now().Add(2 * time.Second)
		for !tester.HasText(label) {
			if time.Now().After(deadline) {
				t.Fatalf("missing %s, got %v", label, tester.Texts())
			}
			time.Sleep(time.Millisecond)
			tester.Frame()
		}
	}
	settle := func() {
		tester.Frame()
		tester.Advance(settingsControlTransition.Duration)
		tester.Frame()
		for _, element := range tester.AccessAll() {
			if element.Role == ui.RoleDialog || element.Role == ui.RoleMenuButton {
				t.Fatalf("browser setup should stay inline, got %+v", element)
			}
		}
	}
	click := func(label string) {
		t.Helper()
		if err := tester.Click(label); err != nil {
			t.Fatal(err)
		}
		settle()
	}
	update := func(browsers ...browserConnection) {
		state.Set(settingsConnections{browserLoaded: true, browsers: browserConnections{Selected: "first", Browsers: browsers}})
		settle()
	}
	chrome := browserConnection{ID: "first", Browser: "chrome", Connected: true}
	brave := browserConnection{ID: "second", Browser: "brave", Connected: true}

	choose := func(name string) {
		t.Helper()
		label := settingsText("connectBrowser") + " · " + name
		waitFor(label)
		click(label)
	}
	checkInstallLinks := func() {
		t.Helper()
		var previous ui.Rect
		for _, name := range []string{locales.ExtensionStore("Chrome"), locales.ExtensionStore("Edge"), locales.ExtensionStore("Firefox"), "GitHub Releases"} {
			button, ok := tester.AccessByRole(ui.RoleButton, settingsText("installExtension")+" · "+name)
			if !ok || button.Disabled != (name != "GitHub Releases") || button.Bounds.W == 0 {
				t.Fatalf("unexpected install link %s: %+v", name, button)
			}
			if button.Bounds.Y >= settingsRowHeight || previous.W != 0 && (button.Bounds.Y != previous.Y || button.Bounds.X < previous.X+previous.W) {
				t.Fatalf("installation links should share one row at the top: %v, %v", previous, button.Bounds)
			}
			previous = button.Bounds
		}
	}
	waitFor("Brave")
	checkSettingsTitleHelp(t, tester, "connectBrowser", settingsText("connectBrowserHelp"))
	checkInstallLinks()
	click(settingsText("installExtension") + " · GitHub Releases")
	if urls := tester.OpenedURLs(); len(urls) != 1 || urls[0] != "https://github.com/newsnext/newsnext/releases" {
		t.Fatalf("package link: %v", urls)
	}
	if tester.HasText(settingsText("addConnection")) || tester.HasText(settingsText("connectAfterInstall")) || tester.HasText(settingsText("installInProfile")) {
		t.Fatal("first use should show available browsers without selecting one")
	}
	for _, name := range []string{"Chromium", "Microsoft Edge", settingsText("browserDiagnostics")} {
		if tester.HasText(name) {
			t.Fatalf("unexpected option %s", name)
		}
	}
	choose("Brave")
	// Brave has no bundled store icon. Keep its system icon as it comes online.
	iconColor := func(label string) color.RGBA {
		t.Helper()
		r, ok := tester.Find(label)
		if !ok {
			t.Fatalf("missing %s", label)
		}
		return tester.Image().RGBAAt(int(r.X)-uiInsetPanel-12, int(r.Y+r.H/2))
	}
	chooserIcon := iconColor("Brave")
	if _, err := os.Stat(requests); !os.IsNotExist(err) {
		t.Fatal("detection registered a browser")
	}
	choose("Brave")
	if !tester.HasText("Brave") || tester.HasText(settingsText("connectAfterInstall")) {
		t.Fatal("a second click should close only the selected browser")
	}
	update(chrome)
	waitFor(settingsText("addConnection"))
	update()
	click(settingsText("browserRecheck"))
	choose("Chrome")
	waitFor(settingsText("connectAfterInstall"))
	if _, err := os.Stat(requests); !os.IsNotExist(err) || !tester.HasText("Brave") {
		t.Fatal("viewing installation options registered a host or hid other choices")
	}
	checkInstallLinks()
	if tester.HasText(settingsText("addConnection")) || tester.HasText(settingsText("browserDiagnostics")) {
		t.Fatal("premature connection or diagnostic")
	}
	click(settingsText("browserConnect"))
	waitFor(settingsText("browserWaiting"))
	if data, _ := os.ReadFile(requests); string(data) != "install-native-host chrome\n" {
		t.Fatalf("unexpected registration %q", data)
	}
	tester.Advance(31 * time.Second)
	waitFor(locales.BrowserCheckExtension(mygo.App.Name()))
	click(settingsText("retry"))
	waitFor(settingsText("browserWaiting"))
	update(chrome)
	waitFor(settingsText("addConnection"))
	waitFor(settingsText("browserDefault"))
	checkInstallLinks()
	if tester.HasText(settingsText("connectAfterInstall")) || tester.HasText("Brave") || tester.HasText(settingsText("connectBrowser")) {
		t.Fatal("installation details left on the only connection", tester.Texts())
	}
	offline := chrome
	offline.Connected = false
	update(offline)
	waitFor(settingsText("browserDefaultOffline"))
	click(settingsText("manageConnection") + " · Chrome")
	click(settingsText("reconnectBrowser"))
	waitFor(settingsText("browserWaiting"))
	update(offline, browserConnection{ID: "different", Browser: "chrome", Connected: true})
	if !tester.HasText(settingsText("reconnectHelp")) || tester.HasText(settingsText("connectAfterInstall")) || tester.HasText(settingsText("connectBrowser")) {
		t.Fatalf("reconnect should only wait for the original profile: %v", tester.Texts())
	}
	update(chrome)
	if tester.HasText(settingsText("browserWaiting")) {
		t.Fatal("original profile did not finish reconnecting")
	}
	waitFor(settingsText("addConnection"))
	manage := func(name string) string { return settingsText("manageConnection") + " · " + name }
	add := settingsText("addConnection")
	if trigger, ok := tester.AccessByRole(ui.RoleDisclosure, add); !ok || trigger.Expanded || trigger.Bounds.W > 200 || trigger.Bounds.H > settingsControlHeight {
		t.Fatalf("expected compact add disclosure, got %+v", trigger)
	}
	if err := tester.Focus(add); err != nil {
		t.Fatal(err)
	}
	tester.Key(0, ui.KeyEnter)
	settle()
	if len(tester.Menu()) != 0 || !tester.HasText("Brave") || !tester.HasText(settingsText("manageConnection")+" · Chrome") || tester.HasText(settingsText("connectAfterInstall")) {
		t.Fatal("adding a connection navigated away from the saved list")
	}
	if tester.HasText(settingsText("connectBrowser") + " · Chrome") {
		t.Fatal("a saved browser should not be offered twice")
	}
	checkSettingsTitleHelp(t, tester, "addConnection", settingsText("installInProfile"))
	tester.Advance(31 * time.Second)
	if tester.HasText(settingsText("browserWaiting")) || tester.HasText(locales.BrowserCheckExtension(mygo.App.Name())) || tester.HasExactText(settingsText("browserConnect")) {
		t.Fatalf("a profile hint should not start setup, got %v", tester.Texts())
	}
	choose("Brave")
	if tester.HasText(settingsText("browserWaiting")) || tester.HasText(settingsText("installInProfile")) {
		t.Fatal("changing browser kept the previous setup active")
	}
	click(settingsText("browserConnect"))
	waitFor(settingsText("browserWaiting"))
	click(add)
	tester.Advance(31 * time.Second)
	tester.Frame()
	if tester.HasText("Brave") || tester.HasText(settingsText("browserWaiting")) || tester.HasText(locales.BrowserCheckExtension(mygo.App.Name())) {
		t.Fatal("closing the browser list left setup or a retry prompt visible")
	}
	known := browserConnection{ID: "known", Browser: "chrome"}
	update(chrome, known)
	click(add)
	if tester.HasText(settingsText("connectAfterInstall")) {
		t.Fatal("reopening the browser list restored a previous selection")
	}
	waitFor(settingsText("browserRecheck"))
	known.Connected = true
	update(chrome, known)
	if !tester.HasText(settingsText("browserRecheck")) {
		t.Fatal("a known profile finished setup")
	}
	other := browserConnection{ID: "other", Browser: "chrome", Name: "Work", Connected: true}
	update(chrome, other)
	waitFor("Chrome · Work")
	waitFor(settingsText("addConnection"))
	if tester.HasText(settingsText("installInProfile")) || tester.HasText(settingsText("browserRecheck")) {
		t.Fatal("new profile did not collapse setup")
	}
	waitFor(settingsText("browserDefault"))
	click(settingsText("manageConnection") + " · Chrome · Work")
	waitFor(settingsText("connectionName"))
	click(settingsText("connectionName"))
	tester.Type(" draft")
	tester.Frame()
	click(settingsText("cancel"))
	if !tester.HasText(settingsText("connectionName")) || !tester.HasText(settingsText("setDefaultBrowser")) {
		t.Fatal("cancel should discard the draft without collapsing the connection")
	}
	click(settingsText("connectionName"))
	tester.Type(" 2")
	tester.Frame()
	if tester.HasText(settingsText("setDefaultBrowser")) {
		t.Fatal("switching the default could discard the draft name")
	}
	click(settingsText("saveBrowser"))
	if command != "app.renameBrowserConnection" || params["browserConnectionId"] != "other" || params["name"] == "Work" {
		t.Fatal(command, params)
	}

	update(offline, other)
	click(settingsText("manageConnection") + " · Chrome · first")
	click(settingsText("relinkConnection"))
	if button, ok := tester.AccessByRole(ui.RoleButton, settingsText("confirmRelink")); !ok || !button.Disabled {
		t.Fatal("restoring a connection requires selecting its replacement")
	}
	click(settingsText("chooseReplacement") + " · Chrome · Work")
	waitFor(settingsText("confirmRelinkHelp"))
	click(settingsText("confirmRelink"))
	if command != "app.relinkBrowserConnection" || params["browserConnectionId"] != "first" || params["replacementId"] != "other" {
		t.Fatal(command, params)
	}
	click(settingsText("manageConnection") + " · Chrome · first")
	click(settingsText("removeConnection"))
	waitFor(settingsText("changeDefaultBeforeRemoval"))
	if confirm, ok := tester.AccessByRole(ui.RoleButton, settingsText("confirmRemoveBrowser")); !ok || !confirm.Disabled {
		t.Fatal("removing the default requires selecting another connection first")
	}
	update(offline)
	waitFor(settingsText("removeConnectionHelp"))
	click(settingsText("cancel"))
	if command == "app.removeBrowserConnection" {
		t.Fatal("cancel removed the connection")
	}
	click(settingsText("removeConnection"))
	click(settingsText("confirmRemoveBrowser"))
	if command != "app.removeBrowserConnection" || params["browserConnectionId"] != "first" {
		t.Fatal("did not confirm the intended connection", command, params)
	}
	update(chrome)
	click(add)
	if err := os.WriteFile(requests+".fail", nil, 0600); err != nil {
		t.Fatal(err)
	}
	choose("Brave")
	click(settingsText("browserConnect"))
	waitFor(settingsText("browserSetupFailed"))
	if tester.HasText(settingsText("browserWaiting")) {
		t.Fatal("failed setup advanced to install")
	}
	if err := os.Remove(requests + ".fail"); err != nil {
		t.Fatal(err)
	}
	click(settingsText("retry"))
	waitFor(settingsText("browserWaiting"))
	update(chrome, browserConnection{ID: "third", Browser: "firefox", Connected: true})
	if !tester.HasText(settingsText("browserWaiting")) {
		t.Fatal("unrelated browser finished setup")
	}
	update(chrome, brave, browserConnection{ID: "zen", Browser: "zen", Connected: true})
	if tester.HasText(settingsText("connectBrowser")) {
		t.Fatalf("all browsers connected, expected a single group without repeated statuses, got %v", tester.Texts())
	}
	bounds := func(label string) ui.Rect {
		t.Helper()
		r, ok := tester.Find(label)
		if !ok {
			t.Fatalf("missing %q", label)
		}
		return r
	}
	checkDefault := func(name string) {
		t.Helper()
		row := bounds(manage(name))
		mark := bounds(settingsText("browserDefault"))
		if mark.Y < row.Y || mark.Y+mark.H > row.Y+row.H || row.W < 500 {
			t.Fatalf("expected the default mark in the full %s row: %v, %v", name, row, mark)
		}
		if tester.HasText(settingsText("setDefaultBrowser")) {
			t.Fatal("default actions should only appear in connection details")
		}
	}
	checkDefault("Chrome")
	// Leave just enough room for the disclosure, with the choices below the fold.
	tester.Resize(518, 276)
	settle()
	click(add)
	waitFor(settingsText("browserRecheck"))
	trigger, _ := tester.AccessByRole(ui.RoleDisclosure, add)
	manual, _ := tester.AccessByRole(ui.RoleButton, settingsText("addBrowser"))
	if trigger.Bounds.H != settingsControlHeight || manual.Bounds.H != settingsRowHeight-2*uiSpacing {
		t.Fatalf("expanding the picker should reveal its header and choices: %v, %v", trigger.Bounds, manual.Bounds)
	}
	tester.Resize(518, 420)
	settle()
	if tester.HasText(settingsText("connectBrowser")+" · ") || !tester.HasText(settingsText("addBrowser")) {
		t.Fatal("saved browsers should only be listed as connections")
	}
	header, recheck := bounds(add), bounds(settingsText("browserRecheck"))
	if header.Y != recheck.Y || header.X+header.W > recheck.X {
		t.Fatalf("add and rescan should share one row: %v, %v", header, recheck)
	}
	choice, savedRow := bounds(settingsText("addBrowser")), bounds(manage("Chrome"))
	if choice.X != savedRow.X || choice.W != savedRow.W || choice.H != savedRow.H || choice.X*2+choice.W != 518 {
		t.Fatalf("unaligned disclosure rows: %v, %v", choice, savedRow)
	}
	click(add)
	if got := iconColor("Brave"); got != chooserIcon {
		t.Fatalf("connected browser lost its system icon: %v, want %v", got, chooserIcon)
	}
	click(manage("Chrome"))
	if tester.HasText(settingsText("setDefaultBrowser")) || tester.HasText(settingsText("removeConnection")) {
		t.Fatal("default connection offered redundant actions")
	}
	click(manage("Chrome"))
	if tester.HasText(settingsText("connectionName")) {
		t.Fatal("clicking a connection again should collapse its settings")
	}
	click(manage("Brave"))
	braveRow, field, nextRow := bounds(manage("Brave")), bounds(settingsText("connectionName")), bounds(manage("Zen"))
	if field.Y < braveRow.Y+braveRow.H || field.Y+field.H > nextRow.Y {
		t.Fatalf("connection controls should expand between rows: %v, %v, %v", braveRow, field, nextRow)
	}
	click(manage("Zen"))
	if row, ok := tester.AccessByRole(ui.RoleButton, manage("Brave")); !ok || row.Expanded {
		t.Fatal("opening Zen should collapse Brave")
	}
	click(manage("Brave"))
	if command == "app.selectBrowser" {
		t.Fatal("opening details changed the default")
	}
	click(settingsText("setDefaultBrowser"))
	if command != "app.selectBrowser" || params["browserConnectionId"] != "second" {
		t.Fatal(command, params)
	}
	// The saved marker only moves after confirmation, even while edits are locked.
	checkLocked := func(name string) {
		t.Helper()
		click(manage(name))
		if button, ok := tester.AccessByRole(ui.RoleButton, settingsText("setDefaultBrowser")); !ok || !button.Disabled {
			t.Fatalf("switching to %s should be disabled: %+v", name, button)
		}
		click(manage(name))
	}
	next := state.Get()
	next.browserBusy = true
	state.Set(next)
	tester.Frame()
	checkDefault("Chrome")
	checkLocked("Brave")
	next.browserBusy = false
	next.browsers.Selected = "second"
	next.browsers.Readonly = true
	state.Set(next)
	tester.Frame()
	checkDefault("Brave")
	checkLocked("Chrome")
	chrome.Connected = false
	update(chrome, brave)
	waitFor(settingsText("browserDefaultOffline"))
	click(manage("Chrome"))
	if tester.HasText(settingsText("setDefaultBrowser")) {
		t.Fatal("offline browser still available for selection")
	}
	click(add)
	if tester.HasText(settingsText("connectionName")) {
		t.Fatal("adding a connection kept the previous profile expanded")
	}
	waitFor(settingsText("browserRecheck"))
	if tester.HasExactText(settingsText("browserConnect")) || tester.HasText(settingsText("browserWaiting")) {
		t.Fatal("adding a profile while the original is offline should not register a host")
	}
	if data, _ := os.ReadFile(requests); string(data) != "install-native-host chrome\ninstall-native-host chrome\ninstall-native-host chrome\ninstall-native-host brave\ninstall-native-host brave\ninstall-native-host brave\n" {
		t.Fatalf("unexpected registration %q", data)
	}
	click(settingsText("addBrowser"))
	waitFor(settingsText("browserFamily"))
	click(settingsText("addBrowser"))
	if tester.HasText(settingsText("browserFamily")) {
		t.Fatal("the custom browser form did not collapse")
	}
	click(settingsText("addBrowser"))
	click(settingsText("chooseBrowser"))
	click(settingsText("chooseDirectory"))
	click(settingsText("saveBrowser"))
	waitFor("Example")
	settle()
	saved, err := browser.Load(root)
	if err != nil || len(saved) != 1 || saved[0].App != application || saved[0].Location != folder || saved[0].Family != browser.Chromium {
		t.Fatalf("saved %v: %v", saved, err)
	}
	if data, _ := os.ReadFile(requests); strings.Contains(string(data), "Example") {
		t.Fatal("saving registered a host")
	}
	click(settingsText("browserConnect"))
	waitFor(settingsText("browserWaiting"))
	if data, _ := os.ReadFile(requests); !strings.HasSuffix(string(data), "install-native-host Example\n") {
		t.Fatalf("missing custom registration %q", data)
	}
	update(chrome, brave, browserConnection{ID: "third", Browser: "Example", Connected: true})
	if tester.HasText(settingsText("browserWaiting")) {
		t.Fatal("custom browser did not connect")
	}
	if err := tester.Focus(manage("Example")); err != nil {
		t.Fatal(err)
	}
	tester.Key(0, ui.KeyEnter)
	settle()
	if params["browserConnectionId"] != "second" || tester.HasText(settingsText("browserFamily")) {
		t.Fatal("opening a connection with Enter changed the default or edited the browser")
	}
	click(settingsText("setDefaultBrowser"))
	if command != "app.selectBrowser" || params["browserConnectionId"] != "third" {
		t.Fatal("failed to select the custom browser")
	}
	command = ""
	click(manage("Example"))
	click(settingsText("editBrowser") + " · Example")
	if command == "app.selectBrowser" {
		t.Fatal("editing the connected browser changed the default")
	}
	folder = filepath.Join(root, "different")
	click(settingsText("chooseDirectory"))
	firefox, ok := tester.AccessByRole(ui.RoleRadio, "Firefox")
	if !ok {
		t.Fatal("missing Firefox family option")
	}
	tester.ClickAt(firefox.Bounds.Center())
	settle()
	click(settingsText("saveBrowser"))
	saved, err = browser.Load(root)
	if err != nil || len(saved) != 1 || saved[0].Location != folder || saved[0].Family != browser.Firefox {
		t.Fatalf("edited %v: %v", saved, err)
	}
	waitFor(settingsText("editBrowser") + " · Example")
	click(settingsText("editBrowser") + " · Example")
	if current, ok := tester.AccessByRole(ui.RoleRadio, "Firefox"); !ok || !current.Checked {
		t.Fatal("reopening a custom browser used stale settings")
	}
	click(settingsText("removeBrowser"))
	click(settingsText("confirmRemoveBrowser"))
	saved, err = browser.Load(root)
	if err != nil || len(saved) != 0 {
		t.Fatalf("removed %v: %v, texts %v", saved, err, tester.Texts())
	}
	if len(tester.Untracked())+len(tester.OwnedWrites())+len(tester.StaticEffects()) != 0 {
		t.Fatalf("reactive issues %v %v %v", tester.Untracked(), tester.OwnedWrites(), tester.StaticEffects())
	}
}

type testBrowserShell struct{}

func (testBrowserShell) InstalledApps() ([]mygo.InstalledApp, error) {
	return []mygo.InstalledApp{{Path: "/Applications/Google Chrome.app"}, {Name: "Brave Browser", ID: "com.brave.Browser", Path: "/Brave Browser.app"}, {Name: "Zen", Path: "/Zen.app"}, {Name: "Firefox Developer Edition", Path: "/Firefox Developer Edition.app"}}, nil
}
func (testBrowserShell) FileIcon(path string, size int) ([]byte, error) {
	if path == "/Applications/Google Chrome.app" {
		return nil, os.ErrNotExist
	}
	return appIcons[0].PNG, nil
}

func TestBrowserFamilyAndHostLocation(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	app := filepath.Join(home, "example")
	resources := home
	want := filepath.Join(home, ".mozilla")
	if runtime.GOOS == "darwin" {
		app = filepath.Join(home, "Example.app")
		resources = filepath.Join(app, "Contents", "Resources")
		want = filepath.Join(home, "Library", "Application Support", "Mozilla")
	}
	if got := suggestedFamily(app); got != browser.Chromium {
		t.Fatalf("unexpected fallback %q", got)
	}
	if err := os.MkdirAll(resources, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(resources, "omni.ja"), nil, 0600); err != nil {
		t.Fatal(err)
	}
	family := suggestedFamily(app)
	if got := suggestedLocation(app, family); family != browser.Firefox || got != want {
		t.Fatalf("fork type %q, host location %q, want Firefox at %q", family, got, want)
	}
}

func TestKnownBrowserSuggestionsUsePresetHosts(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	for _, b := range browser.Presets(runtime.GOOS, home) {
		app := filepath.Join(home, b.ID)
		if runtime.GOOS == "darwin" {
			app = filepath.Join(home, b.Name+".app")
		}
		family := suggestedFamily(app)
		if got := suggestedLocation(app, family); family != b.Family || got != b.Location {
			t.Errorf("%s suggested %s at %q, want %s at %q", b.Name, family, got, b.Family, b.Location)
		}
	}
}

func TestInstalledBrowserIDs(t *testing.T) {
	for app, want := range map[mygo.InstalledApp]string{
		{ID: "app.zen-browser.zen", Name: "Zen Browser"}: "zen",
		{ID: "com.quark.desktop", Name: "夸克"}:            "quark",
		{ID: "com.brave.Browser", Name: "Localized"}:     "brave",
		{ID: "vivaldi-stable.desktop"}:                   "vivaldi",
		{ID: "com.operasoftware.OperaGX", Name: "Opera"}: "opera-gx",
		{Path: "/Applications/ChatGPT Atlas.app"}:        "atlas",
		{Name: "Zen Browser"}:                            "zen",
		{Name: "Firefox Developer Edition"}:              "",
	} {
		if got := installedBrowserID(app); got != want {
			t.Errorf("app %+v: got %q, want %q", app, got, want)
		}
	}
}
