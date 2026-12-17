package app

import (
	"testing"
	"testing/synctest"
	"time"
)

func TestRadarPanelIdleRelease(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		var idle radarIdleTimer
		releases := 0
		release := func() { releases++ }
		idle.start(release)
		time.Sleep(5*time.Minute - time.Millisecond)
		synctest.Wait()
		if releases != 0 {
			t.Fatal("panel released early")
		}
		idle.stop()
		time.Sleep(time.Minute)
		synctest.Wait()
		if releases != 0 {
			t.Fatal("reopened panel released")
		}
		idle.start(release)
		time.Sleep(5 * time.Minute)
		synctest.Wait()
		if releases != 1 || idle.timer != nil {
			t.Fatal("hidden panel was not released exactly once")
		}
	})
}

func TestRadarPanelIgnoresQueuedExpiryAfterReopen(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		original := appMain
		defer func() { appMain = original }()
		queue := make(chan func(), 1)
		appMain = func(f func()) { queue <- f }
		var idle radarIdleTimer
		idle.start(func() { t.Fatal("stale expiry destroyed the current panel") })
		expired := <-queue
		idle.stop()
		idle.start(func() {})
		expired()
		if idle.timer == nil {
			t.Fatal("stale expiry canceled the next release")
		}
		idle.stop()
	})
}
