package main

import "testing"

func TestBackgroundActivityFollowsBackendLifecycle(t *testing.T) {
	previous := keepBackgroundRunning
	t.Cleanup(func() { keepBackgroundRunning = previous })
	acquired, released := 0, 0
	keepBackgroundRunning = func(reason string) func() {
		if reason == "" {
			t.Error("background activity has no reason")
		}
		acquired++
		done := false
		return func() {
			if done {
				t.Error("background activity was released more than once")
			}
			done = true
			released++
		}
	}
	assertActivity := func(wantAcquired, wantReleased int) {
		t.Helper()
		appMain(func() {
			if acquired != wantAcquired || released != wantReleased {
				t.Errorf("background activity: acquired %d, released %d; want %d, %d", acquired, released, wantAcquired, wantReleased)
			}
		})
	}

	a := recoveryApp(t)
	assertActivity(1, 0)

	// Replacing the subscription must not retain the previous activity.
	appMain(a.startConnectionsSession)
	assertActivity(2, 1)

	appMain(a.startBackend)
	waitBackendState(t, a, "ready")
	assertActivity(3, 2)

	crashBackend(t, a)
	assertActivity(3, 3)

	appMain(a.startBackend)
	waitBackendState(t, a, "ready")
	assertActivity(4, 3)

	appMain(func() { a.shutdown(false) })
	a.waitForShutdown()
	assertActivity(4, 4)
	appMain(a.stopConnectionsSession)
	assertActivity(4, 4)
}
