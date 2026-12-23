package app

import (
	"context"
	"embed"
	"errors"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"github.com/MoeForge/moego/json"
	"github.com/egoist/mygo"
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

func (settings *nativeSettings) browserView() {
	connections := settings.connections.Get
	settingsHeading("browsers")
	settingsGroup(func() {
		ui.Show(func() bool {
			state := connections()
			return state.browserLoaded && len(state.browsers.Browsers) > 0
		}, func() {
			settingsRow("usingBrowser", "", func() {
				ui.Box().Disabled(func() bool {
					state := connections()
					return state.browsers.Readonly || state.browserBusy
				}).Children(func() {
					settingsPicker("usingBrowser", func() string { return connections().browsers.Selected }, func() []settingsChoice { return connections().browsers.choices() }, settings.app.selectBrowser)
				})
			})
		}, func() {
			ui.Text(func() string {
				state := connections()
				if !state.browserLoaded {
					return state.browserStatus
				}
				return settingsText("noConnectedBrowsers")
			}).Style(s.FontSize(settingsTextSize(13)), s.TextColor(settingsInk(settingsInkTextFaint)), s.Width(s.Fill), s.Padding(settingsRowInset))
		})
		settingsStatus(func() string { return connections().browserError }, true)
	})
	extensionInstallView()
	browserDiagnostics(settings.app.resources, mygo.Shell)
}

func (b browserConnections) choices() []settingsChoice {
	options := make([]settingsChoice, 0, len(b.Browsers))
	for _, browser := range b.Browsers {
		label := b.label(browser)
		if !browser.Connected {
			label += " · " + settingsText("browserDisconnected")
		}
		options = append(options, settingsChoice{browser.ID, label, !browser.Connected})
	}
	return options
}

type browserDiagnostic struct {
	Browser   string     `json:"browser"`
	Supported *bool      `json:"supported"`
	Icon      *ui.Bitmap `json:"-"`
	Present   bool       `json:"present"`
	Valid     bool       `json:"valid"`
}

type browserShell interface {
	InstalledApps() ([]mygo.InstalledApp, error)
	FileIcon(string, int) ([]byte, error)
}

func checkBrowserHosts(ctx context.Context, resources string, shell browserShell) ([]browserDiagnostic, error) {
	if resources == "" {
		return nil, errors.New("missing bundled CLI")
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, bundledCLI(resources), "doctor", "--json")
	configureCommandProcess(cmd)
	data, err := cmd.Output()
	if err != nil {
		return nil, err
	}
	var report struct {
		Hosts []browserDiagnostic `json:"nativeHosts"`
	}
	if err := json.Unmarshal(data, &report); err != nil {
		return nil, err
	}
	if len(report.Hosts) == 0 {
		return nil, errors.New("missing browser diagnostics")
	}
	apps, err := shell.InstalledApps()
	if err != nil {
		return nil, err
	}
	hosts := report.Hosts[:0]
	for _, host := range report.Hosts {
		if host.Supported != nil && !*host.Supported {
			continue
		}
		for _, app := range apps {
			if !matchesBrowser(host.Browser, app) {
				continue
			}
			if err := ctx.Err(); err != nil {
				return nil, err
			}
			if png, err := shell.FileIcon(app.Path, 52); err == nil {
				host.Icon, _ = ui.DecodeBitmap(png)
			}
			hosts = append(hosts, host)
			break
		}
	}
	return hosts, nil
}

func matchesBrowser(id string, app mygo.InstalledApp) bool {
	name := browserNames[id]
	if name == "" || app.Path == "" {
		return false
	}
	if known := browserIDs[strings.ToLower(app.ID)]; known != "" {
		return known == id
	}
	return strings.EqualFold(app.Name, name) || strings.EqualFold(filepath.Base(app.Path), name+".app")
}

func (host browserDiagnostic) status() string {
	bridge := "bridgeMissing"
	if host.Valid {
		bridge = "bridgeValid"
	} else if host.Present {
		bridge = "bridgeInvalid"
	}
	return settingsText(bridge)
}

func browserDiagnostics(resources string, shell browserShell) {
	revision := ui.NewSignal(0)
	results := ui.NewAsync(revision.Get, func(ctx context.Context, _ int) ([]browserDiagnostic, error) {
		return checkBrowserHosts(ctx, resources, shell)
	})
	pending := func() bool { return ui.IsPending(func() { results.Get() }) }

	ui.Errored(func(_ error, retry func()) {
		settingsHeading("detectedBrowsers")
		settingsGroup(func() {
			ui.Row().Style(s.Width(s.Fill), s.Padding(settingsRowInset)).Children(func() {
				settingsLabel(settingsText("browserStatusUnavailable")).Style(s.Grow(1))
				settingsAction(settingsText("browserRecheck")).OnClick(retry)
			})
		})
	}, func() {
		ui.Loading(func() {
			settingsHeading("detectedBrowsers")
			settingsLabel(settingsText("browserChecking")).Style(s.Padding(settingsRowInset))
		}, func() {
			ui.Row().Style(s.Width(s.Fill), s.Padding(uiInsetPanel, settingsRowInset, 0, 0)).Children(func() {
				settingsHeading("detectedBrowsers")
				ui.Box().Style(s.Grow(1))
				settingsAction(func() string {
					if pending() {
						return settingsText("browserChecking")
					}
					return settingsText("browserRecheck")
				}).Disabled(pending).OnClick(func() { revision.Set(revision.Peek() + 1) })
			})
			settingsGroup(func() {
				ui.For(results.Get, func(host browserDiagnostic) browserDiagnostic { return host }, browserRow)
				ui.Show(func() bool { return len(results.Get()) == 0 }, func() {
					settingsLabel(settingsText("noDetectedBrowsers")).Style(s.Padding(settingsRowInset), s.TextColor(settingsInk(settingsInkTextMuted)))
				})
			})
		})
	})
}

var browserIDs = map[string]string{
	"com.google.chrome": "chrome", "org.mozilla.firefox": "firefox", "com.microsoft.edgemac": "edge", "com.quark.desktop": "quark", "org.chromium.chromium": "chromium",
	"google-chrome.desktop": "chrome", "firefox.desktop": "firefox", "microsoft-edge.desktop": "edge", "chromium.desktop": "chromium",
}

var browserNames = map[string]string{
	"chrome": "Google Chrome", "firefox": "Firefox", "edge": "Microsoft Edge",
	"chromium": "Chromium", "ego-lite": "ego lite", "dia": "Dia", "arc": "Arc", "quark": "Quark",
}

// Leave unpublished listings blank until their store URLs are available.
var extensionStores = []struct{ id, name, url string }{
	{"chrome", "Chrome", ""},
	{"firefox", "Firefox", ""},
	{"edge", "Edge", ""},
}

//go:embed extension-stores/*.png
var storeIcons embed.FS

func extensionInstallView() {
	c := ui.Current()
	settingsHeading("installExtension")
	ui.Row().Style(s.Width(s.Fill), s.Gap(uiInsetPanel)).Children(func() {
		for _, store := range extensionStores {
			button := ui.ButtonBase().Label(settingsText("installExtension")+" · "+store.name).
				Style(s.Height(42), s.Grow(1), s.Width(0), s.MinWidth(0), s.Radius(21), s.Padding(0, settingsControlInset)).
				Disabled(store.url == "")
			settingsButtonSurface(button, true).Children(func() {
				ui.Row().Style(s.Gap(uiInsetPanel)).Children(func() {
					data, _ := storeIcons.ReadFile("extension-stores/" + store.id + ".png")
					if icon, err := ui.DecodeBitmap(data); err == nil {
						ui.Image(icon).Style(s.Width(21), s.Height(21), s.NoShrink(true))
					}
					settingsLabel(store.name).Style(s.SingleLine(true))
				})
			})
			button.OnClick(func() {
				if store.url != "" {
					c.OpenURL(store.url)
				}
			})
		}
	})
}

func browserRow(host browserDiagnostic) {
	ui.Row().Style(s.Width(s.Fill), s.MinHeight(58), s.Padding(settingsRowInset), s.Gap(uiInsetPanel)).Children(func() {
		if host.Icon != nil {
			ui.Image(host.Icon).Style(s.Width(26), s.Height(settingsControlHeight), s.NoShrink(true))
		} else {
			ui.Icon(settingsBrowserIcon).Style(s.Width(26), s.Height(settingsControlHeight), s.NoShrink(true))
		}
		ui.Column().Style(s.Grow(1), s.MinWidth(0), s.Gap(uiSpacing)).Children(func() {
			settingsLabel(browserNames[host.Browser])
			ui.Text(host.status()).Style(s.FontSize(settingsTextSize(12)), s.TextColor(settingsInk(settingsInkTextMuted)))
		})
	})
}
