package server

import (
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"syscall"
	"testing"

	"newsnext/server/protocol"
)

func TestDaemonNetworkProxy(t *testing.T) {
	s, ctx := newCardSocketTest(t)
	const target = "http://feed.invalid/news"
	req, _ := http.NewRequestWithContext(ctx, "GET", target, nil)
	if s.workspace.networkProxy().Mode != "environment" {
		t.Fatal("unexpected default")
	}
	want, _ := http.ProxyFromEnvironment(req)
	if got, err := s.workspace.proxyForRequest(req); err != nil || canonical(got) != canonical(want) {
		t.Fatal("environment proxy not respected")
	}
	proxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.String() != target {
			t.Error("expected absolute URL", r.URL)
		}
		io.WriteString(w, "via proxy")
	}))
	defer proxy.Close()
	manual := Object{"mode": "manual", "url": proxy.URL}
	if _, err := s.Call(ctx, "app.updateProxy", manual); err != nil {
		t.Fatal(err)
	}
	for _, client := range []*http.Client{s.httpClient, s.rssClient} {
		response, err := client.Do(req.Clone(ctx))
		if err != nil {
			t.Fatal(err)
		}
		body, err := io.ReadAll(response.Body)
		response.Body.Close()
		if err != nil || string(body) != "via proxy" {
			t.Fatal("proxy not used", err)
		}
	}
	for _, address := range []string{"http://127.0.0.1/", "https://localhost:9000", "http://[::1]/"} {
		local, _ := http.NewRequest("GET", address, nil)
		if got, err := s.workspace.proxyForRequest(local); err != nil || got != nil {
			t.Fatal("loopback proxied")
		}
	}
	if s.imageTransport.(requestTransport).base.(*http.Transport).Proxy != nil {
		t.Fatal("image requests must use the restricted dialer")
	}
	settings, err := s.Call(ctx, "app.webAccess", Object{})
	if err != nil || canonical(object(settings)["proxy"]) != canonical(manual) {
		t.Fatal("proxy missing from native settings", err)
	}
	copy, err := openWorkspace(s.Config.Root, true, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer copy.Close()
	if copy.networkProxy().URL != proxy.URL {
		t.Fatal("proxy was not persisted")
	}
	for _, bad := range []Object{{"mode": "other"}, {"mode": "manual"}, {"mode": "direct", "url": proxy.URL}, {"mode": "manual", "url": "http://user:pass@localhost:1080"}} {
		if _, err := s.Call(ctx, "app.updateProxy", bad); err == nil {
			t.Fatal("unexpectedly accepted", bad)
		}
	}
	if s.workspace.networkProxy().URL != proxy.URL {
		t.Fatal("invalid settings changed active proxy")
	}
	proxy.Close()
	if _, err := s.httpClient.Do(req.Clone(ctx)); err == nil || !strings.Contains(err.Error(), "127.0.0.1") {
		t.Fatal("unavailable proxy must fail without a direct retry", err)
	}
	for _, mode := range []string{"direct", "environment"} {
		if _, err := s.Call(ctx, "app.updateProxy", Object{"mode": mode}); err != nil {
			t.Fatal(err)
		}
		got, err := s.workspace.proxyForRequest(req)
		if err != nil || mode == "direct" && got != nil || mode == "environment" && canonical(got) != canonical(want) {
			t.Fatal("switch failed", mode, err)
		}
	}
}

func TestProxyAddressValidation(t *testing.T) {
	for _, input := range []string{"http://localhost:8080", "https://example.org:443/", "socks5://[::1]:1080"} {
		if !(protocol.ProxySettings{Mode: "manual", URL: input}).Valid() {
			t.Errorf("rejected %s", input)
		}
	}
	for _, input := range []string{"localhost:8080", "http://:80", "http://localhost", "http://localhost:0", "socks5://localhost:65536", "ftp://a:80", "http://a:80/path", "https://a:80?secret", "http://a:80#fragment", "http://user:pwd@a:80"} {
		if (protocol.ProxySettings{Mode: "manual", URL: input}).Valid() {
			t.Errorf("accepted %s", input)
		}
	}
}

func TestNetworkResetLogOmitsRequestURL(t *testing.T) {
	s := &Server{logs: &logger{level: "info"}}
	op := &net.OpError{Op: "read", Net: "tcp", Addr: &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1), Port: 1080}, Err: syscall.ECONNRESET}
	s.logConnectionReset(&url.Error{Op: "Get", URL: "https://example.org/?token=secret", Err: op})
	entries := s.logs.list(10)
	if len(entries) != 1 || entries[0].Message != op.Error() {
		t.Fatal(entries)
	}
}
