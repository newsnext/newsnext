package app

import (
	"testing"
	"time"

	"github.com/egoist/mygo"
	"newsnext/desktop/internal/app/locales"
)

func TestWebAccessTrayLANAndDirectLinks(t *testing.T) {
	previous := openWebExternal
	opened := make(chan string, 4)
	openWebExternal = func(address string) error { opened <- address; return nil }
	defer func() { openWebExternal = previous }()
	a := &desktopApp{backendState: "ready", peek: &peekBrowser{}}
	menu := a.webAccessMenuItem()
	if len(menu.Submenu) != 6 || !menu.Submenu[0].Disabled || !menu.Submenu[1].Disabled || !menu.Submenu[2].Disabled || !menu.Submenu[3].Disabled {
		t.Fatal("unknown access state allowed a toggle or browser launch")
	}
	s := &nativeConnectionsSession{webLoaded: true, web: webAccessSettings{
		Enabled: true, LAN: true, Port: 2333, LocalAddress: "http://127.0.0.1:2333",
		Addresses: []string{"http://192.168.2.237:2333", "http://10.0.0.2:2333"},
	}}
	a.connections = s
	a.connection.Frontend = "mygo://localhost/"
	menu = a.webAccessMenuItem()
	if menu.Label != locales.WebAccessPort("2333") {
		t.Fatal("Web access title is missing its current port")
	}
	allow, local, allowLAN, lan := menu.Submenu[0], menu.Submenu[1], menu.Submenu[2], menu.Submenu[3]
	if len(menu.Submenu) != 6 || allow.Label != locales.AllowWebAccess() || !allow.Checked || allow.Disabled || allowLAN.Label != locales.LanAccess() || allowLAN.Type != mygo.MenuItemCheckbox || !allowLAN.Checked || allowLAN.Disabled || local.Label != "127.0.0.1:2333" || lan.Label != "192.168.2.237:2333" || local.Disabled || lan.Disabled {
		t.Fatal("menu should contain Web and LAN toggles and two addresses without schemes")
	}
	if menu.Submenu[4].Type != mygo.MenuItemSeparator || menu.Submenu[5].Label != locales.SettingsMenu() || menu.Submenu[5].Click == nil {
		t.Fatal("Web settings entry is missing below the access controls")
	}
	addresses := []string{s.web.LocalAddress, s.web.Addresses[0]}
	for i, link := range []*mygo.MenuItem{local, lan} {
		if link.ToolTip != locales.OpenBrowser() {
			t.Fatal("address link is missing its browser action hint")
		}
		link.Click(nil, nil)
		select {
		case address := <-opened:
			if address != addresses[i] {
				t.Fatalf("clicked %q but opened %q", link.Label, address)
			}
		case <-time.After(5 * time.Second):
			t.Fatal("link did not open directly in the browser")
		}
	}
	s.web.LocalAddress = "https://127.0.0.1:2443"
	secure := a.webAccessMenuItem().Submenu[1]
	if secure.Label != "127.0.0.1:2443" {
		t.Fatal("HTTPS scheme remained visible in the address")
	}
	secure.Click(nil, nil)
	select {
	case address := <-opened:
		if address != s.web.LocalAddress {
			t.Fatal("address label removed HTTPS from the actual launch URL")
		}
	case <-time.After(5 * time.Second):
		t.Fatal("HTTPS link did not open")
	}
	s.web.Readonly = true
	menu = a.webAccessMenuItem()
	if !menu.Submenu[0].Disabled || menu.Submenu[1].Disabled || !menu.Submenu[2].Disabled || menu.Submenu[3].Disabled {
		t.Fatal("read-only mode should permit browsing but prevent changes")
	}
	a.toggleLANAccess()
	s.web.Readonly, s.web.HostManaged = false, true
	if a.webAccessMenuItem().Submenu[0].Disabled || !a.webAccessMenuItem().Submenu[2].Disabled {
		t.Fatal("environment-managed LAN setting remained editable")
	}
	a.toggleLANAccess()
	s.web.HostManaged, s.web.LAN = false, false
	menu = a.webAccessMenuItem()
	if !menu.Submenu[0].Checked || menu.Submenu[1].Disabled || menu.Submenu[2].Checked || !menu.Submenu[3].Disabled {
		t.Fatal("turning LAN off should leave the local link available")
	}
	lan.Click(nil, nil)
	select {
	case address := <-opened:
		t.Fatal("stale LAN link opened after access was disabled", address)
	default:
	}
	s.web.Enabled, s.web.LAN = false, true
	menu = a.webAccessMenuItem()
	if menu.Submenu[0].Checked || menu.Submenu[0].Disabled || !menu.Submenu[1].Disabled || !menu.Submenu[2].Disabled || !menu.Submenu[3].Disabled {
		t.Fatal("disabled Web access should keep LAN controls and links disabled")
	}
	a.toggleLANAccess()
	s.web.Enabled, s.webBusy = true, true
	menu = a.webAccessMenuItem()
	if !menu.Submenu[0].Disabled || !menu.Submenu[1].Disabled || !menu.Submenu[2].Disabled || !menu.Submenu[3].Disabled {
		t.Fatal("pending change retained access actions")
	}
	s.webBusy, a.backendState = false, "failed"
	menu = a.webAccessMenuItem()
	if !menu.Submenu[0].Disabled || !menu.Submenu[1].Disabled || !menu.Submenu[2].Disabled || !menu.Submenu[3].Disabled {
		t.Fatal("failed server retained access actions")
	}
}
