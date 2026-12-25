package browser

import (
	"path/filepath"
	"strings"
)

// Match the desktop's installed apps and the native host's parent process
// against the same names. A shared host location does not imply a shared ID.
type preset struct {
	id, name, family    string
	mac, linux, windows string
	aliases             []string
}

// Native messaging can use a different vendor's path even without that
// vendor's browser installed. Keep these separate from profile locations.
// https://github.com/brave/brave-core/blob/master/app/brave_main_delegate.cc#L130-L150
// https://help.opera.com/en/extensions/message-passing/
// https://github.com/keepassxreboot/keepassxc/blob/develop/src/browser/NativeMessageInstaller.cpp#L41-L70
// https://github.com/AdguardTeam/CompatibilityIssues/blob/master/mac/browsers.json
const (
	chromeMac     = "Google/Chrome"
	chromeWindows = `Google\Chrome`
)

var presets = []preset{
	{"chrome", "Google Chrome", Chromium, chromeMac, ".config/google-chrome", chromeWindows,
		[]string{"com.google.Chrome", "google-chrome.desktop", "google-chrome"}},
	{"chromium", "Chromium", Chromium, "Chromium", ".config/chromium", "Chromium",
		[]string{"org.chromium.Chromium", "chromium.desktop", "chromium-browser.desktop", "chromium-browser"}},
	{"edge", "Microsoft Edge", Chromium, "Microsoft Edge", ".config/microsoft-edge", `Microsoft\Edge`,
		[]string{"com.microsoft.edgemac", "microsoft-edge.desktop", "msedge"}},
	{"firefox", "Firefox", Firefox, "Mozilla", ".mozilla", "Mozilla",
		[]string{"org.mozilla.firefox", "firefox.desktop", "Mozilla Firefox"}},
	{"brave", "Brave", Chromium, chromeMac, ".config/BraveSoftware/Brave-Browser", chromeWindows,
		[]string{"com.brave.Browser", "brave-browser.desktop", "Brave Browser", "brave-browser"}},
	{"vivaldi", "Vivaldi", Chromium, "Vivaldi", ".config/vivaldi", chromeWindows,
		[]string{"com.vivaldi.Vivaldi", "vivaldi-stable.desktop", "vivaldi.desktop", "vivaldi-stable", "vivaldi-bin"}},
	{"opera", "Opera", Chromium, chromeMac, ".config/opera", chromeWindows,
		[]string{"com.operasoftware.Opera", "opera.desktop", "Opera Stable", "Opera Browser"}},
	{"opera-gx", "Opera GX", Chromium, "com.operasoftware.OperaGX", ".config/opera-gx", chromeWindows,
		[]string{"com.operasoftware.OperaGX", "opera-gx.desktop", "Opera GX Stable", "Opera GX Browser", "operagx"}},
	{"zen", "Zen", Firefox, "Mozilla", ".mozilla", "Mozilla",
		[]string{"app.zen-browser.zen", "zen.desktop", "zen-browser.desktop", "zen-browser", "Zen Browser", "zen-bin"}},
	{"librewolf", "LibreWolf", Firefox, "LibreWolf", ".librewolf", "Mozilla",
		[]string{"net.librewolf.librewolf", "librewolf.desktop"}},
	{"floorp", "Floorp", Firefox, "Mozilla", "", "", []string{"org.mozilla.floorp"}},
	{"helium", "Helium", Chromium, "net.imput.helium", ".config/net.imput.helium", "",
		[]string{"net.imput.helium", "net.imput.helium.desktop", "helium.desktop"}},
	{"atlas", "ChatGPT Atlas", Chromium, "com.openai.atlas/browser-data/host", "", "", []string{"com.openai.atlas"}},
	{"comet", "Comet", Chromium, chromeMac, "", "", []string{"ai.perplexity.comet"}},
	{"ego-lite", "ego lite", Chromium, "Citro Labs/ego lite", "", "", nil},
	{"dia", "Dia", Chromium, "Dia/User Data", "", "", nil},
	{"arc", "Arc", Chromium, "Arc/User Data", "", "", nil},
	{"quark", "Quark", Chromium, "Quark", "", "", []string{"com.quark.desktop"}},
}

func (p preset) browser() Browser {
	return Browser{ID: p.id, Name: p.name, Family: p.family}
}

var byName = func() map[string]Browser {
	index := make(map[string]Browser)
	for _, p := range presets {
		b := p.browser()
		for _, name := range append([]string{p.id, p.name}, p.aliases...) {
			index[strings.ToLower(name)] = b
		}
	}
	return index
}()

// Match exact system IDs, app names and executables to avoid confusing release channels.
func Identify(name string) Browser {
	return byName[strings.ToLower(name)]
}

func Presets(platform, home string) []Browser {
	result := make([]Browser, 0, len(presets))
	for _, p := range presets {
		b := p.browser()
		switch platform {
		case "darwin":
			b.Location = filepath.Join(home, "Library/Application Support", p.mac)
		case "linux":
			if p.linux != "" {
				b.Location = filepath.Join(home, p.linux)
			}
		case "windows":
			b.Location = p.windows
		}
		if b.Location != "" {
			result = append(result, b)
		}
	}
	return result
}
