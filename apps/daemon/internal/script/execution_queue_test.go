package script

import (
	"context"
	"errors"
	"testing"
	"testing/synctest"
	"time"
)

type executionAdmission struct {
	release func()
	err     error
}

func waitForExecution(q *executionQueue, ctx context.Context) <-chan executionAdmission {
	result := make(chan executionAdmission, 1)
	go func() {
		release, err := q.acquire(ctx, false)
		result <- executionAdmission{release, err}
	}()
	return result
}

func acquireExecution(t *testing.T, q *executionQueue) func() {
	t.Helper()
	release, err := q.acquire(t.Context(), true)
	if err != nil {
		t.Fatal(err)
	}
	return release
}

func assertExecutionQueueState(t *testing.T, q *executionQueue, active, slow, waiting int) {
	t.Helper()
	q.mu.Lock()
	defer q.mu.Unlock()
	if q.active != active || q.slow != slow || len(q.waiters) != waiting {
		t.Fatalf("Execution queue: active=%d, slow=%d, waiting=%d; want %d, %d, %d", q.active, q.slow, len(q.waiters), active, slow, waiting)
	}
}

func assertExecutionOverload(t *testing.T, err error) {
	t.Helper()
	var failure *Error
	if !errors.As(err, &failure) || failure.Code != "RPC_OVERLOADED" {
		t.Fatalf("Expected script overload, got %v", err)
	}
}

func TestExecutionQueueCompensatesSlowScriptAndShrinks(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		q := newExecutionQueue()
		slow := acquireExecution(t, q)
		time.Sleep(slowScriptThreshold / 2)
		var fast []func()
		for range baseScriptExecutions - 1 {
			fast = append(fast, acquireExecution(t, q))
		}
		waiting := waitForExecution(q, t.Context())
		synctest.Wait()
		time.Sleep(slowScriptThreshold/2 - time.Nanosecond)
		synctest.Wait()
		assertExecutionQueueState(t, q, 4, 0, 1)
		time.Sleep(time.Nanosecond)
		synctest.Wait()
		var replacement executionAdmission
		select {
		case replacement = <-waiting:
			if replacement.err != nil {
				t.Fatal(replacement.err)
			}
		default:
			t.Fatal("Slow execution did not admit its replacement")
		}
		assertExecutionQueueState(t, q, 5, 1, 0)
		slow()
		slow() // Releasing twice must not remove another execution's capacity.
		assertExecutionQueueState(t, q, 4, 0, 0)
		_, err := q.acquire(t.Context(), true)
		assertExecutionOverload(t, err)
		replacement.release()
		for _, release := range fast {
			release()
		}
		time.Sleep(slowScriptThreshold)
		synctest.Wait()
		assertExecutionQueueState(t, q, 0, 0, 0)
	})
}

func TestExecutionQueueNeverExceedsHardLimit(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		q := newExecutionQueue()
		var releases []func()
		for range baseScriptExecutions {
			releases = append(releases, acquireExecution(t, q))
		}
		time.Sleep(slowScriptThreshold)
		synctest.Wait()
		for range maxScriptExecutions - baseScriptExecutions {
			releases = append(releases, acquireExecution(t, q))
		}
		ctx, cancel := context.WithCancel(t.Context())
		waiting := waitForExecution(q, ctx)
		synctest.Wait()
		time.Sleep(2 * slowScriptThreshold)
		synctest.Wait()
		assertExecutionQueueState(t, q, 8, 8, 1)
		_, err := q.acquire(t.Context(), true)
		assertExecutionOverload(t, err)
		cancel()
		if result := <-waiting; !errors.Is(result.err, context.Canceled) {
			t.Fatalf("Queued cancellation: %v", result.err)
		}
		for _, release := range releases {
			release()
		}
		assertExecutionQueueState(t, q, 0, 0, 0)
	})
}

func TestExecutionQueueBoundsWaitingAndRejectsReentry(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		q := newExecutionQueue()
		var releases []func()
		for range baseScriptExecutions {
			releases = append(releases, acquireExecution(t, q))
		}
		ctx, cancel := context.WithCancel(t.Context())
		var waiting []<-chan executionAdmission
		for range maxQueuedExecutions {
			waiting = append(waiting, waitForExecution(q, ctx))
		}
		synctest.Wait()
		assertExecutionQueueState(t, q, 4, 0, 64)
		_, err := q.acquire(t.Context(), false)
		assertExecutionOverload(t, err)
		_, err = q.acquire(t.Context(), true)
		assertExecutionOverload(t, err)
		cancel()
		for _, result := range waiting {
			if admission := <-result; !errors.Is(admission.err, context.Canceled) {
				t.Fatalf("Queued cancellation: %v", admission.err)
			}
		}
		for _, release := range releases {
			release()
		}
		time.Sleep(slowScriptThreshold)
		synctest.Wait()
		assertExecutionQueueState(t, q, 0, 0, 0)
		if _, err := q.acquire(ctx, false); !errors.Is(err, context.Canceled) {
			t.Fatalf("Canceled execution was admitted: %v", err)
		}
	})
}

func TestExecutionQueuePreservesOrderAfterHeadCancellation(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		q := newExecutionQueue()
		var releases []func()
		for range baseScriptExecutions {
			releases = append(releases, acquireExecution(t, q))
		}
		ctx, cancel := context.WithCancel(t.Context())
		head := waitForExecution(q, ctx)
		synctest.Wait()
		next := waitForExecution(q, t.Context())
		synctest.Wait()
		last := waitForExecution(q, t.Context())
		synctest.Wait()
		cancel()
		if admission := <-head; !errors.Is(admission.err, context.Canceled) {
			t.Fatalf("Queue head cancellation: %v", admission.err)
		}
		releases[0]()
		synctest.Wait()
		select {
		case <-last:
			t.Fatal("Later execution bypassed the queue")
		default:
		}
		admission := <-next
		if admission.err != nil {
			t.Fatal(admission.err)
		}
		admission.release()
		admission = <-last
		if admission.err != nil {
			t.Fatal(admission.err)
		}
		admission.release()
		for _, release := range releases[1:] {
			release()
		}
		assertExecutionQueueState(t, q, 0, 0, 0)
	})
}
