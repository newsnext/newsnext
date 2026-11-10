package server

import (
	"context"
	"errors"
	"sync/atomic"
	"testing"
	"time"
)

func waitForSharedWaiters[T any](t *testing.T, group *sharedWork[T], key string, count int) {
	t.Helper()
	deadline := time.After(2 * time.Second)
	for {
		group.mu.Lock()
		call := group.pending[key]
		ready := call != nil && call.waiters == count
		group.mu.Unlock()
		if ready {
			return
		}
		select {
		case <-deadline:
			t.Fatal("Callers did not join the shared work")
		case <-time.After(time.Millisecond):
		}
	}
}

func TestSharedWorkKeepsOtherCallersAlive(t *testing.T) {
	var group sharedWork[int]
	lifetime, stop := context.WithCancel(t.Context())
	t.Cleanup(func() { stop(); group.wait() })
	first, cancelFirst := context.WithCancel(lifetime)
	defer cancelFirst()
	release := make(chan struct{})
	var executions atomic.Int32
	started := make(chan context.Context, 1)
	run := func(ctx context.Context) (int, error) {
		executions.Add(1)
		started <- ctx
		select {
		case <-release:
			return 42, nil
		case <-ctx.Done():
			return 0, ctx.Err()
		}
	}
	firstDone := make(chan error, 1)
	go func() { _, err := group.do(first, lifetime, "feed", run); firstDone <- err }()
	waitForSharedWaiters(t, &group, "feed", 1)
	execution := <-started
	secondDone := make(chan int, 1)
	go func() {
		value, err := group.do(lifetime, lifetime, "feed", run)
		if err != nil {
			t.Errorf("Remaining caller failed: %v", err)
		}
		secondDone <- value
	}()
	waitForSharedWaiters(t, &group, "feed", 2)
	cancelFirst()
	if err := <-firstDone; !errors.Is(err, context.Canceled) {
		t.Fatalf("Canceled caller returned %v", err)
	}
	if execution.Err() != nil {
		t.Fatal("Canceling the first HTTP request canceled another caller's work")
	}
	close(release)
	if value := <-secondDone; value != 42 || executions.Load() != 1 {
		t.Fatalf("Shared work was not reused: value=%d, executions=%d", value, executions.Load())
	}
}

func TestSharedWorkStopsAfterItsLastCallerAndAllowsRecovery(t *testing.T) {
	var group sharedWork[int]
	lifetime, stop := context.WithCancel(t.Context())
	t.Cleanup(func() { stop(); group.wait() })
	caller, cancel := context.WithCancel(lifetime)
	stopped := make(chan struct{})
	done := make(chan error, 1)
	go func() {
		_, err := group.do(caller, lifetime, "feed", func(ctx context.Context) (int, error) {
			<-ctx.Done()
			close(stopped)
			return 0, ctx.Err()
		})
		done <- err
	}()
	waitForSharedWaiters(t, &group, "feed", 1)
	cancel()
	if err := <-done; !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
	select {
	case <-stopped:
	case <-time.After(2 * time.Second):
		t.Fatal("Abandoned work kept using upstream resources")
	}
	value, err := group.do(lifetime, lifetime, "feed", func(context.Context) (int, error) { return 7, nil })
	if err != nil || value != 7 {
		t.Fatalf("A new request reused abandoned work: %d, %v", value, err)
	}
}

func TestSharedWorkPreservesValuesAndStopsWithItsLifetime(t *testing.T) {
	type executionKey struct{}
	var group sharedWork[int]
	lifetime, stop := context.WithCancel(t.Context())
	t.Cleanup(func() { stop(); group.wait() })
	caller := context.WithValue(t.Context(), executionKey{}, 12)
	done := make(chan error, 1)
	go func() {
		_, err := group.do(caller, lifetime, "insight", func(ctx context.Context) (int, error) {
			if ctx.Value(executionKey{}) != 12 {
				t.Error("Script execution context was lost")
			}
			<-ctx.Done()
			return 0, ctx.Err()
		})
		done <- err
	}()
	waitForSharedWaiters(t, &group, "insight", 1)
	stop()
	if err := <-done; !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
}
