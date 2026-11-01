package main

import (
	"context"
	"os"
	"testing"
	"time"

	"github.com/egoist/mygo"
	"newsnext/desktop/src/internal/protocol"
)

// The updater's quit event stays uncanceled and drains the owned backend before relaunch.
func TestUpdateQuitDrainsBackend(t *testing.T) {
	resources := testResources(t, "ready")
	backend := newBackend(func(protocol.Message) {})
	ctx, cancel := context.WithCancel(context.Background())
	if _, err := backend.start(ctx, resources); err != nil {
		t.Fatal(err)
	}
	started := make(chan struct{})
	close(started)
	a := &desktopApp{backend: backend, cancel: cancel, started: started}
	t.Setenv("NEWSNEXT_DESKTOP_BACKGROUND", "1")
	event := &mygo.QuitEvent{}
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
}
