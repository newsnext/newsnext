package main

import (
	"bytes"
	"testing"
	"time"

	"github.com/egoist/mygo/ui"
)

func TestSettingsSelectionBackgroundSlidesAndRetargets(t *testing.T) {
	a := settingsTest(t)
	s := &nativeSettings{app: a, loaded: true}
	a.settings = s
	tester := ui.NewTester(s.view, 760, 560)
	tester.Move(700, 500)
	tester.Advance(time.Second)
	accent := tester.Image().RGBAAt(180, 67)
	selectionTop := func() int {
		pixels := tester.Image()
		for y := 51; y < 306; y++ {
			if pixels.RGBAAt(180, y) == accent {
				return y
			}
		}
		t.Fatal("selection background disappeared")
		return -1
	}
	start := selectionTop()
	a.settingsTab = "about"
	tester.Frame()
	if selectionTop() != start {
		t.Fatal("selection jumped instead of starting at its current position")
	}
	tester.Advance(80 * time.Millisecond)
	mid := selectionTop()
	if mid <= start || mid >= start+6*37 {
		t.Fatal("selection did not move through an intermediate position")
	}
	a.settingsTab = "general"
	tester.Frame()
	if next := selectionTop(); next < mid-20 || next > mid+40 {
		t.Fatal("interrupted selection jumped to a different position")
	}
	tester.Advance(time.Second)
	if selectionTop() != start {
		t.Fatal("selection did not settle at the new target")
	}
	tester.SetPreferences(ui.Preferences{ReduceMotion: true, TextScale: 1})
	a.settingsTab = "about"
	tester.Frame()
	if selectionTop() != start+6*37 {
		t.Fatal("reduced motion did not switch selection immediately")
	}
}

func TestSettingsSegmentsMoveAndResizeSharedBackground(t *testing.T) {
	a := settingsTest(t)
	selected := "short"
	tester := ui.NewTester(func(c *ui.Context) {
		c.SetTheme(a.settingsTheme(false))
		settingsSegments(c, "test-segments", []string{"short", "long"}, []string{"Short", "Much longer option"}, selected, func(value string) { selected = value })
	}, 600, 60)
	tester.Move(590, 50)
	tester.Advance(time.Second)
	accent := a.settingsTheme(false).Accent
	bounds := func() (int, int) {
		left, right := -1, -1
		for x := 0; x < 600; x++ {
			pixel := tester.Image().RGBAAt(x, 10)
			if pixel.R == accent.R && pixel.G == accent.G && pixel.B == accent.B {
				if left < 0 {
					left = x
				}
				right = x
			}
		}
		if left < 0 {
			t.Fatal("selected segment background disappeared")
		}
		return left, right
	}
	startLeft, startRight := bounds()
	initialPixels := append([]byte(nil), tester.Image().Pix...)
	selected = "long"
	tester.Frame()
	if !bytes.Equal(initialPixels, tester.Image().Pix) {
		t.Fatal("segment colors changed before the background started moving")
	}
	tester.Advance(80 * time.Millisecond)
	midLeft, midRight := bounds()
	tester.Advance(time.Second)
	endLeft, endRight := bounds()
	if !(startLeft < midLeft && midLeft < endLeft && startRight < midRight && midRight < endRight) {
		t.Fatal("segment background did not move and resize through intermediate positions")
	}
	if endRight-endLeft <= startRight-startLeft {
		t.Fatal("background did not fit the longer option")
	}
	tester.SetPreferences(ui.Preferences{ReduceMotion: true, TextScale: 1})
	selected = "short"
	tester.Frame()
	left, right := bounds()
	if left != startLeft || right != startRight {
		t.Fatal("reduced motion did not restore the first segment immediately")
	}
}
