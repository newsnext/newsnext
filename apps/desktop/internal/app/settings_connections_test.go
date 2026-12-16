package app

import (
	"testing"
	"time"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
	"newsnext/server/protocol"
)

func TestSettingsAddressCopyFeedback(t *testing.T) {
	const address = "http://127.0.0.1:7332"
	settings := &nativeSettings{}
	tester := ui.NewTester(func() {
		ui.Column().Style(s.Width(s.Fill), s.Height(s.Fill)).Children(func() { settings.address(address, nil) })
	}, 500, 100)
	t.Cleanup(tester.Close)
	feedback := settingsText("webAddressCopied")
	if tester.HasText(feedback) {
		t.Fatal("copy feedback appeared before copying")
	}
	copyAddress := func() {
		t.Helper()
		if err := tester.Click(settingsText("copyWebAddress") + ": " + address); err != nil {
			t.Fatal(err)
		}
		if tester.Clipboard() != address || !tester.HasText(feedback) {
			t.Fatal("copying did not update the clipboard and show feedback")
		}
		link, _ := tester.Find(address)
		status, _ := tester.Find(feedback)
		if status.X < link.X+link.W || status.Y >= link.Y+link.H || status.Y+status.H <= link.Y {
			t.Fatal("copy feedback was not beside its address")
		}
	}
	copyAddress()
	tester.Advance(1500 * time.Millisecond)
	copyAddress()
	tester.Advance(500 * time.Millisecond)
	if !tester.HasText(feedback) {
		t.Fatal("the first copy's deadline cleared the newer feedback")
	}
	tester.Advance(1500 * time.Millisecond)
	if tester.HasText(feedback) {
		t.Fatal("copy feedback did not expire without further interaction")
	}
}

func TestSettingsLANAddressQRCode(t *testing.T) {
	const address = "http://192.168.0.20:7444"
	settings := &nativeSettings{}
	tester := ui.NewTester(func() {
		settings.address(address, ui.NewSignal(""))
	}, 500, 280)
	t.Cleanup(tester.Close)
	show, hide := settingsText("showWebQRCode"), settingsText("hideWebQRCode")
	image := show + ": " + address
	if _, visible := tester.Find(image); visible {
		t.Fatal("QR code appeared before being requested")
	}
	if err := tester.Click(show); err != nil {
		t.Fatal(err)
	}
	if bounds, visible := tester.Find(image); !visible || bounds.W < 100 || bounds.W != bounds.H {
		t.Fatalf("No square QR code appeared for the LAN address: %+v, %t", bounds, visible)
	}
	if err := tester.Click(hide); err != nil {
		t.Fatal(err)
	}
	if _, visible := tester.Find(image); visible {
		t.Fatal("QR code remained visible after hiding it")
	}
}

func TestNetworkDraftsSurviveWebRefresh(t *testing.T) {
	a := settingsTest(t)
	web := webAccessSettings{Port: 7332, Proxy: protocol.ProxySettings{Mode: "manual", URL: "http://localhost:8080"}}
	a.connections = &nativeConnectionsSession{webLoaded: true, web: web}
	settings := newNativeSettings(a)
	if settings.port.Peek() != "7332" || settings.proxyMode.Peek() != "manual" || settings.proxyURL.Peek() != web.Proxy.URL {
		t.Fatal("opening settings did not load the current network configuration")
	}
	settings.port.Set("")
	settings.proxyURL.Set("socks5://localhost:1080")
	next := web
	next.LAN = true
	settings.receiveWeb(web, next)
	if settings.port.Peek() != "" || settings.proxyURL.Peek() != "socks5://localhost:1080" {
		t.Fatal("a LAN change overwrote network drafts")
	}
}

func TestProxyModeControls(t *testing.T) {
	settings := &nativeSettings{busy: ui.NewSignal(false), proxyMode: ui.NewSignal("environment"), proxyURL: ui.NewSignal(""), connections: ui.NewStore(settingsConnections{webAvailable: true})}
	tester := ui.NewTester(func() { ui.Column().Style(s.Width(s.Fill), s.Height(s.Fill)).Children(settings.proxyView) }, 540, 260)
	t.Cleanup(tester.Close)
	for _, key := range []string{"proxyEnvironment", "proxyDirect", "proxyManual"} {
		if !tester.HasText(settingsText(key)) {
			t.Fatal("missing proxy mode", key)
		}
	}
	if err := tester.Click(settingsText("proxyManual")); err != nil {
		t.Fatal(err)
	}
	settings.proxyURL.Set("http://invalid")
	tester.Advance(time.Millisecond)
	if !tester.HasText(settingsText("proxyInvalid")) {
		t.Fatal("missing proxy address validation")
	}
	settings.proxyURL.Set("socks5://127.0.0.1:1080")
	tester.Advance(time.Millisecond)
	if tester.HasText(settingsText("proxyInvalid")) {
		t.Fatal("valid proxy rejected")
	}
	if err := tester.Click(settingsText("proxyDirect")); err != nil {
		t.Fatal(err)
	}
	if settings.proxyMode.Peek() != "direct" {
		t.Fatal("direct mode not selected")
	}
}
