package app

import (
	"context"
	"testing"
)

func TestPeekReaderPreferenceAndNavigation(t *testing.T) {
	a, flush, fail := preferenceTest(t)
	if err := a.setReaderSite("example.com", true); err != nil {
		t.Fatal(err)
	}
	flush()
	if !a.confirmedPreferences.ReaderSites["example.com"] || a.confirmedPreferences.ReaderSites["other.test"] {
		t.Fatal("website reader preference was not retained")
	}
	ctx, cancel := context.WithCancel(context.Background())
	p := newPeekBrowser(a)
	p.address.Set("https://example.com/article")
	p.reader.state.Set(peekReaderState{ready: true, busy: true})
	p.reader.cancel = cancel
	p.resetReader()
	if ctx.Err() == nil || !a.readerSites[p.reader.site] || p.reader.state.Peek().ready || p.reader.state.Peek().busy {
		t.Fatal("navigation did not cancel extraction and use the saved default")
	}
	p.address.Set("http://EXAMPLE.com:8080/another-article")
	p.resetReader()
	if !a.readerSites[p.reader.site] {
		t.Fatal("another page on the same website lost its saved preference")
	}
	p.address.Set("https://other.test/article")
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
	flush()
	flush()
	p.address.Set("https://example.com/article")
	p.resetReader()
	if a.readerSites[p.reader.site] {
		t.Fatal("disabled website still enabled the reader")
	}
	fail(true)
	if err := a.setReaderSite("example.com", true); err != nil {
		t.Fatal(err)
	}
	flush()
	if a.readerSites["example.com"] || !a.readerSites["other.test"] {
		t.Fatal("failed preference write changed confirmed defaults")
	}
	if err := a.setReaderSite("other.test", false); err != nil {
		t.Fatal(err)
	}
	flush()
	if !a.readerSites["other.test"] {
		t.Fatal("failed removal erased the website preference")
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
