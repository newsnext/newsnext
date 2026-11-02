package main

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

func TestPeekReaderPreferenceAndNavigation(t *testing.T) {
	a := settingsTest(t)
	if err := a.setReaderSite("example.com", true); err != nil {
		t.Fatal(err)
	}
	reopened := &desktopApp{connection: a.connection}
	reopened.loadPreferences()
	if !reopened.readerSites["example.com"] || reopened.readerSites["other.test"] {
		t.Fatal("website reader preference was not retained independently")
	}
	ctx, cancel := context.WithCancel(context.Background())
	p := &peekBrowser{app: a, address: "https://example.com/article", reader: peekReader{ready: true, busy: true, cancel: cancel}}
	p.resetReader()
	if ctx.Err() == nil || !a.readerSites[p.reader.site] || p.reader.ready || p.reader.busy {
		t.Fatal("navigation did not cancel extraction and use the saved default")
	}
	p.address = "http://EXAMPLE.com:8080/another-article"
	p.resetReader()
	if !a.readerSites[p.reader.site] {
		t.Fatal("another page on the same website lost its saved preference")
	}
	p.address = "https://other.test/article"
	p.resetReader()
	if a.readerSites[p.reader.site] {
		t.Fatal("reader preference leaked into another website")
	}
	if err := a.setReaderSite("other.test", true); err != nil {
		t.Fatal(err)
	}
	if err := a.setReaderSite("example.com", false); err != nil {
		t.Fatal(err)
	}
	p.address = "https://example.com/article"
	p.resetReader()
	if a.readerSites[p.reader.site] {
		t.Fatal("disabled website still enabled the reader")
	}
	path := filepath.Join(a.connection.Root, "runtime", "desktop", "window.json.tmp")
	if err := os.Mkdir(path, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := a.setReaderSite("example.com", true); err == nil || a.readerSites["example.com"] || !a.readerSites["other.test"] {
		t.Fatal("failed preference write did not preserve the website defaults")
	}
	if err := a.setReaderSite("other.test", false); err == nil || !a.readerSites["other.test"] {
		t.Fatal("failed preference removal erased the saved website default")
	}
	reopened.loadPreferences()
	if reopened.readerSites["example.com"] || !reopened.readerSites["other.test"] {
		t.Fatal("disabling one website changed another website's persisted preference")
	}
}

func TestPeekReaderWebsiteHost(t *testing.T) {
	for address, expected := range map[string]string{
		"https://EXAMPLE.com:443/article?q=1#heading": "example.com",
		"http://example.com./another":                 "example.com",
		"https://news.example.com/article":            "news.example.com",
		"http://[::1]:3012/article":                   "::1",
		"https:///article":                            "",
		"https://user:password@example.com/":          "",
		"file:///article.html":                        "",
		"mailto:hello@example.com":                    "",
	} {
		if actual := readerSite(address); actual != expected {
			t.Errorf("readerSite(%q) = %q, want %q", address, actual, expected)
		}
	}
}
