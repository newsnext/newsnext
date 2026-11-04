package main

import (
	"math"
	"testing"
	"time"

	"github.com/egoist/mygo/ui"
)

func TestPeekFadeReversesAndResumesWithoutJumping(t *testing.T) {
	closing := false
	var opacity float64
	var settled bool
	tester := ui.NewTester(func(c *ui.Context) {
		opacity, settled = peekPresence(c, true, closing)
	}, 100, 100)
	if opacity != 0 || settled {
		t.Fatal("Peek did not start transparent")
	}
	tester.Advance(80 * time.Millisecond)
	tester.Frame()
	entering := opacity
	if opacity <= 0 || opacity >= 1 || settled {
		t.Fatalf("Peek did not enter: opacity %v, settled %v", opacity, settled)
	}
	closing = true
	tester.Frame()
	if opacity != entering {
		t.Fatal("closing jumped instead of reversing the entrance")
	}
	tester.Advance(30 * time.Millisecond)
	tester.Frame()
	exiting := opacity
	if opacity >= entering {
		t.Fatal("Peek did not fade out")
	}
	closing = false
	tester.Frame()
	if opacity != exiting {
		t.Fatal("reopening jumped instead of resuming from the current opacity")
	}
	tester.Advance(peekFadeDuration)
	tester.Frame()
	if opacity != 1 || !settled {
		t.Fatal("reopened Peek did not finish entering")
	}
	closing = true
	tester.Frame()
	tester.Advance(peekFadeDuration)
	tester.Frame()
	if opacity != 0 || !settled {
		t.Fatal("Peek did not reach the end of its exit")
	}
}

func TestPeekFadeTiming(t *testing.T) {
	visible := false
	var opacity float64
	var settled bool
	tester := ui.NewTester(func(c *ui.Context) {
		opacity, settled = peekPresence(c, visible, false)
	}, 100, 100)
	tester.Advance(time.Second)
	tester.Frame()
	if opacity != 0 || settled {
		t.Fatal("hidden frames consumed the Peek entrance")
	}
	visible = true
	tester.Frame()
	if opacity != 0 || settled {
		t.Fatal("Peek skipped the start of its entrance when shown")
	}
	tester.Advance(50 * time.Millisecond)
	tester.Frame()
	// CSS cubic-bezier(.25, .1, .25, 1) at 1/3 of the fade's duration.
	if math.Abs(opacity-.5758623) > 1e-4 || settled {
		t.Fatalf("Peek did not follow CSS ease: opacity %v, settled %v", opacity, settled)
	}
	tester.Advance(100 * time.Millisecond)
	tester.Frame()
	if opacity != 1 || !settled {
		t.Fatal("Peek did not finish entering at 150ms")
	}
}

func TestPeekFadeRespectsReducedMotion(t *testing.T) {
	closing := false
	var opacity float64
	var settled bool
	tester := ui.NewTester(func(c *ui.Context) {
		opacity, settled = peekPresence(c, true, closing)
	}, 100, 100)
	tester.SetPreferences(ui.Preferences{ReduceMotion: true})
	if opacity != 1 || !settled {
		t.Fatal("reduced motion did not show Peek immediately")
	}
	closing = true
	tester.Frame()
	if opacity != 0 || !settled {
		t.Fatal("reduced motion did not finish closing Peek immediately")
	}
}

func TestPeekAddressURL(t *testing.T) {
	for input, expected := range map[string]string{
		"example.com/?next=https://other.test/":  "https://example.com/?next=https://other.test/",
		"LOCALHOST:3012/":                        "https://LOCALHOST:3012/",
		" https://example.com/article?q=1#part ": "https://example.com/article?q=1#part",
		"http://127.0.0.1:8080/":                 "http://127.0.0.1:8080/",
		"example.com/article":                    "https://example.com/article",
		"//example.com/article":                  "https://example.com/article",
		"localhost:3012/":                        "https://localhost:3012/",
		"example.com:8080/article":               "https://example.com:8080/article",
		"[::1]:3012/":                            "https://[::1]:3012/",
		"例子.测试/文章":                               "https://%E4%BE%8B%E5%AD%90.%E6%B5%8B%E8%AF%95/%E6%96%87%E7%AB%A0",
	} {
		if actual, valid := peekAddressURL(input); !valid || actual != expected {
			t.Errorf("peekAddressURL(%q) = %q, %v; want %q", input, actual, valid, expected)
		}
	}
	for _, input := range []string{"", " ", "/index.html", "javascript:alert(1)", "javascript:443", "tel:123", "data:text/html,test", "file:///tmp/index.html", "mygo://localhost/index.html", "https:///path", "https://user:password@example.com/", "example.com:bad"} {
		if _, valid := peekAddressURL(input); valid {
			t.Errorf("address bar accepted %q", input)
		}
	}
}

func TestPeekAcceptsOnlyWebsitesWithoutCredentials(t *testing.T) {
	for _, address := range []string{"https://example.com/article?q=1#section", "http://127.0.0.1:8080/", "https://例子.测试/"} {
		if !browserURL(address) {
			t.Errorf("website rejected: %s", address)
		}
	}
	for _, address := range []string{"", "/index.html", "mygo://localhost/index.html", "file:///etc/passwd", "javascript:alert(1)", "data:text/html,test", "https:///path", "https://user:password@example.com/", "mailto:hello@example.com", "https://example.com:bad/"} {
		if browserURL(address) {
			t.Errorf("non-website accepted: %s", address)
		}
	}
}

func TestPeekFitsInsideParentContent(t *testing.T) {
	for _, dimensions := range [][2]int{{1280, 820}, {720, 480}, {1023, 768}, {1024, 768}, {2560, 1440}} {
		width, height := dimensions[0], dimensions[1]
		bounds := peekLayout(width, height)
		if bounds.X != (width-bounds.Width)/2 || bounds.Y != 24 || bounds.Width > 1152 || bounds.Height+48 != height || bounds.X < 24 || bounds.X+bounds.Width > width-24 {
			t.Errorf("Peek frame does not fit %dx%d: %v", width, height, bounds)
		}
		if width >= 1024 && bounds.Width != min(1152, width-176) {
			t.Errorf("Peek does not match the Web dialog width at %dx%d: %v", width, height, bounds)
		}
	}
}
