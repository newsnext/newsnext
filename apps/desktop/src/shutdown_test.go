package main

import (
	"context"
	"errors"
	"os"
	"testing"
	"time"

	"github.com/egoist/mygo"
	"newsnext/desktop/src/internal/protocol"
)

// Quit drains the owned backend; only an intentional Quit pauses automatic startup.
func TestQuitDrainsBackend(t *testing.T) {
	for _, tc := range []struct {
		name          string
		sessionEnding bool
	}{
		{name: "update-or-explicit-quit"},
		{name: "session-ending", sessionEnding: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			root := t.TempDir()
			instance, err := claimDesktop(root)
			if err != nil {
				t.Fatal(err)
			}
			defer instance.close()
			if !instance.owns() {
				t.Fatal("test did not claim native ownership")
			}
			resources := testResources(t, "ready")
			backend := newBackend(func(protocol.Message) {})
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			if _, err := backend.start(ctx, resources); err != nil {
				t.Fatal(err)
			}
			defer backend.close(false)
			started := make(chan struct{})
			close(started)
			a := &desktopApp{root: root, instance: instance, backend: backend, cancel: cancel, started: started}
			t.Setenv("NEWSNEXT_DESKTOP_BACKGROUND", "1")
			event := &mygo.QuitEvent{SessionEnding: tc.sessionEnding}
			a.beforeQuit(event)
			done := a.shutdownDone
			a.shutdown(false)
			if event.DefaultPrevented() {
				t.Fatal("quit interception canceled the updater's relaunch")
			}
			if done != a.shutdownDone {
				t.Fatal("shutdown was started more than once")
			}
			if os.Getenv("NEWSNEXT_DESKTOP_BACKGROUND") != "" {
				t.Fatal("relaunched App would remain in background stop-suppression mode")
			}
			select {
			case <-done:
			case <-time.After(5 * time.Second):
				t.Fatal("owned backend did not stop")
			}
			a.waitForShutdown()
			if backend.cmd.ProcessState == nil || !backend.cmd.ProcessState.Exited() {
				t.Fatal("App quit before its backend exited")
			}
			if ctx.Err() == nil {
				t.Fatal("App startup context was not canceled")
			}
			_, err = os.Stat(desktopPausePath(root))
			if tc.sessionEnding && !errors.Is(err, os.ErrNotExist) {
				t.Fatalf("OS session end paused automatic startup: %v", err)
			}
			if !tc.sessionEnding && err != nil {
				t.Fatalf("intentional Quit did not pause automatic startup: %v", err)
			}
			next, err := claimDesktop(root)
			if err != nil {
				t.Fatal(err)
			}
			defer next.close()
			if !next.owns() {
				t.Fatal("quit did not release native ownership")
			}
		})
	}
}
