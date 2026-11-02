package main

import (
	"math"
	"testing"
	"time"

	"github.com/egoist/mygo/ui"
)

func TestPeekMotionReversesAndResumesWithoutJumping(t *testing.T) {
	closing := false
	var pose peekPose
	var settled bool
	tester := ui.NewTester(func(c *ui.Context) {
		pose, settled = peekPresence(c, closing)
	}, 100, 100)
	if pose != (peekPose{scale: .95}) || settled {
		t.Fatal("Peek did not start transparent and centered at 95% scale")
	}
	tester.Advance(80 * time.Millisecond)
	tester.Frame()
	entering := pose
	if pose.opacity <= 0 || pose.opacity >= 1 || pose.scale <= .95 || pose.backdropOpacity >= 1 || settled {
		t.Fatalf("Peek did not enter: %+v, settled %v", pose, settled)
	}
	closing = true
	tester.Frame()
	if pose != entering {
		t.Fatal("closing jumped instead of reversing the entrance")
	}
	tester.Advance(30 * time.Millisecond)
	tester.Frame()
	exiting := pose
	if pose.opacity >= entering.opacity || pose.scale >= entering.scale || pose.backdropOpacity >= entering.backdropOpacity {
		t.Fatal("Peek did not shrink and fade out with its backdrop")
	}
	closing = false
	tester.Frame()
	if pose != exiting {
		t.Fatal("reopening jumped instead of resuming from the current pose")
	}
	tester.Advance(time.Second)
	tester.Frame()
	if pose != (peekPose{opacity: 1, backdropOpacity: 1, scale: 1}) || !settled {
		t.Fatal("reopened Peek did not finish entering")
	}
	closing = true
	tester.Frame()
	tester.Advance(peekBackdropDuration)
	tester.Frame()
	if pose != (peekPose{scale: .95}) || !settled {
		t.Fatal("Peek did not reach the end of its exit")
	}
}

func TestPeekMotionMatchesDialog(t *testing.T) {
	closing := false
	var pose peekPose
	var settled bool
	tester := ui.NewTester(func(c *ui.Context) {
		pose, settled = peekPresence(c, closing)
	}, 100, 100)
	tester.Advance(50 * time.Millisecond)
	tester.Frame()
	// CSS cubic-bezier(.25, .1, .25, 1) at 1/2 and 1/3 of its duration.
	if math.Abs(pose.opacity-.8024034) > 1e-4 || math.Abs(pose.scale-.9901202) > 1e-4 || math.Abs(pose.backdropOpacity-.5758623) > 1e-4 {
		t.Fatalf("Peek did not follow the dialog's CSS ease: %+v", pose)
	}
	tester.Advance(50 * time.Millisecond)
	tester.Frame()
	if pose.opacity != 1 || pose.scale != 1 || pose.backdropOpacity <= 0 || pose.backdropOpacity >= 1 || settled {
		t.Fatalf("content did not finish at 100ms before its backdrop: %+v, settled %v", pose, settled)
	}
	tester.Advance(50 * time.Millisecond)
	tester.Frame()
	if pose != (peekPose{opacity: 1, backdropOpacity: 1, scale: 1}) || !settled {
		t.Fatal("Peek did not finish entering at 150ms")
	}
	closing = true
	tester.Frame()
	tester.Advance(100 * time.Millisecond)
	tester.Frame()
	if pose.opacity != 0 || pose.scale != .95 || pose.backdropOpacity <= 0 || pose.backdropOpacity >= 1 || settled {
		t.Fatalf("content did not finish exiting at 100ms before its backdrop: %+v, settled %v", pose, settled)
	}
	tester.Advance(50 * time.Millisecond)
	tester.Frame()
	if pose != (peekPose{scale: .95}) || !settled {
		t.Fatal("Peek did not finish exiting at 150ms")
	}
}

func TestPeekMotionRespectsReducedMotion(t *testing.T) {
	closing := false
	var pose peekPose
	var settled bool
	tester := ui.NewTester(func(c *ui.Context) {
		pose, settled = peekPresence(c, closing)
	}, 100, 100)
	tester.SetPreferences(ui.Preferences{ReduceMotion: true})
	if pose != (peekPose{opacity: 1, backdropOpacity: 1, scale: 1}) || !settled {
		t.Fatal("reduced motion did not show Peek immediately")
	}
	closing = true
	tester.Frame()
	if pose != (peekPose{scale: 1}) || !settled {
		t.Fatal("reduced motion did not finish closing Peek immediately")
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
		if bounds.X != (width-bounds.Width)/2 || bounds.Y != 24 || bounds.Width > 1152 || bounds.Height+48 != height || bounds.X+bounds.Width+42 > width {
			t.Errorf("Peek and its side controls do not fit %dx%d: %v", width, height, bounds)
		}
		if width >= 1024 && bounds.Width != min(1152, width-176) {
			t.Errorf("Peek does not match the Web dialog width at %dx%d: %v", width, height, bounds)
		}
	}
}
