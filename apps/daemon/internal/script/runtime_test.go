package script

import (
	"context"
	"encoding/json"
	"errors"
	"path/filepath"
	"testing"
	"time"
)

func TestCancelSleepingScript(t *testing.T) {
	for _, closing := range []bool{false, true} {
		name := "request"
		if closing {
			name = "engine"
		}
		t.Run(name, func(t *testing.T) {
			resources, err := filepath.Abs("../../dist")
			if err != nil {
				t.Fatal(err)
			}
			engine := New(resources)
			defer engine.Close()
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			ready := make(chan struct{}, 4)
			finished := make(chan error, 5)
			directory := t.TempDir()
			run := func() {
				_, err := engine.Run(ctx, "execute", Object{"kind": "eval", "script": `await new Promise(resolve => { setTimeout(resolve, 5000); void __sdkCall("ready", {}, "ready", 60000); })`}, directory, Host{Call: func(context.Context, string, json.RawMessage) (any, error) {
					ready <- struct{}{}
					return nil, nil
				}}, nil, nil)
				finished <- err
			}
			count := 1
			if closing {
				count = 4
			}
			for range count {
				go run()
				select {
				case <-ready:
				case <-time.After(5 * time.Second):
					t.Fatal("Script did not start")
				}
			}
			if closing {
				go run()
				deadline := time.Now().Add(time.Second)
				for len(engine.queue) == 0 {
					if time.Now().After(deadline) {
						t.Fatal("Script did not enter the queue")
					}
					time.Sleep(time.Millisecond)
				}
				count++
			}
			time.Sleep(20 * time.Millisecond)
			if closing {
				engine.Close()
			} else {
				cancel()
			}
			deadline := time.After(time.Second)
			for range count {
				select {
				case err := <-finished:
					if err == nil || (!closing && !errors.Is(err, context.Canceled)) {
						t.Fatalf("Script cancellation: %v", err)
					}
				case <-deadline:
					t.Fatal("Cancellation left a sleeping or queued script running")
				}
			}
		})
	}
}
