package app

import (
	"context"
	"github.com/egoist/mygo"
	daemonruntime "newsnext/server/runtime"
	"os"
	"testing"
	"time"
)

func TestQuitDisconnectsClientAndKeepsServer(t *testing.T) {
	for _, ending := range []bool{false, true} {
		t.Run(map[bool]string{false: "quit-or-update", true: "session-ending"}[ending], func(t *testing.T) {
			a := recoveryApp(t)
			pid := a.connection.PID
			root := a.root
			event := &mygo.QuitEvent{SessionEnding: ending}
			appMain(func() { a.beforeQuit(event) })
			select {
			case <-a.shutdownDone:
			case <-time.After(5 * time.Second):
				t.Fatal("client shutdown timed out")
			}
			if event.DefaultPrevented() {
				t.Fatal("quit blocked update relaunch")
			}
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			c, info, err := daemonruntime.Connect(ctx, root, nil)
			if err != nil {
				t.Fatal(err)
			}
			defer c.Close()
			if info.PID != pid {
				t.Fatal("client quit replaced the server")
			}
			if _, err := os.Stat(daemonruntime.PausePath(root)); !os.IsNotExist(err) {
				t.Fatal("client quit paused server")
			}
			next, err := claimDesktop(root)
			if err != nil {
				t.Fatal(err)
			}
			defer next.close()
			if !next.owns() {
				t.Fatal("client did not release native ownership")
			}
		})
	}
}
