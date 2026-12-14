package script

import (
	"context"
	"errors"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/MoeForge/moego/json"
)

func TestSlowScriptsAllowQueuedExecution(t *testing.T) {
	resources, err := filepath.Abs("../../dist")
	if err != nil {
		t.Fatal(err)
	}
	engine := New(resources)
	holding, cancel := context.WithCancel(t.Context())
	var workers sync.WaitGroup
	t.Cleanup(func() { cancel(); engine.Close(); workers.Wait() })
	ready := make(chan struct{}, baseScriptExecutions)
	directory := t.TempDir()
	for range baseScriptExecutions {
		workers.Go(func() {
			_, err := engine.Run(holding, "execute", Object{"kind": "eval", "script": `await __newsnextTransport.call("hold", {}, "hold", 60000)`}, directory, Host{Call: func(ctx context.Context, _ string, _ json.RawMessage) (any, error) {
				ready <- struct{}{}
				<-ctx.Done()
				return nil, ctx.Err()
			}}, nil)
			if holding.Err() == nil {
				t.Errorf("Holding script stopped unexpectedly: %v", err)
			}
		})
	}
	ctx, stop := context.WithTimeout(t.Context(), 5*time.Second)
	defer stop()
	for range baseScriptExecutions {
		select {
		case <-ready:
		case <-ctx.Done():
			t.Fatal("Holding scripts did not fill the baseline capacity")
		}
	}
	output, err := engine.Run(ctx, "execute", Object{"kind": "eval", "script": `return 42`}, directory, Host{}, nil)
	if err != nil {
		t.Fatalf("Queued script could not bypass slow executions: %v", err)
	}
	var packet struct{ Result int }
	if err := json.Unmarshal(output.Value, &packet); err != nil || packet.Result != 42 {
		t.Fatalf("Unexpected queued execution: %s, %v", output.Value, err)
	}
}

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
				_, err := engine.Run(ctx, "execute", Object{"kind": "eval", "script": `await new Promise(resolve => { setTimeout(resolve, 5000); void __newsnextTransport.call("ready", {}, "ready", 60000); })`}, directory, Host{Call: func(context.Context, string, json.RawMessage) (any, error) {
					ready <- struct{}{}
					return nil, nil
				}}, nil)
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
				for {
					engine.executions.mu.Lock()
					queued := len(engine.executions.waiters)
					engine.executions.mu.Unlock()
					if queued > 0 {
						break
					}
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
