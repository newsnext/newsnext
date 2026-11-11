package script

import (
	"context"
	"sync"
	"time"
)

const (
	baseScriptExecutions = 4
	maxScriptExecutions  = 8
	maxQueuedExecutions  = 64
	slowScriptThreshold  = time.Second
)

type executionQueue struct {
	mu      sync.Mutex
	active  int
	slow    int
	waiters []chan struct{}
	changed chan struct{}
}

func newExecutionQueue() *executionQueue {
	return &executionQueue{changed: make(chan struct{})}
}

func (q *executionQueue) acquire(ctx context.Context, nested bool) (func(), error) {
	q.mu.Lock()
	defer q.mu.Unlock()
	if err := context.Cause(ctx); err != nil {
		return nil, err
	}
	if len(q.waiters) == 0 && q.available() {
		return q.start(), nil
	}
	if nested {
		return nil, &Error{Code: "RPC_OVERLOADED", Message: "Script execution is busy"}
	}
	if len(q.waiters) >= maxQueuedExecutions {
		return nil, &Error{Code: "RPC_OVERLOADED", Message: "Script execution queue is full"}
	}
	ticket := make(chan struct{})
	q.waiters = append(q.waiters, ticket)
	for {
		if err := context.Cause(ctx); err != nil {
			for index, waiting := range q.waiters {
				if waiting == ticket {
					q.waiters = append(q.waiters[:index], q.waiters[index+1:]...)
					break
				}
			}
			q.notify()
			return nil, err
		}
		if q.waiters[0] == ticket && q.available() {
			q.waiters = q.waiters[1:]
			q.notify()
			return q.start(), nil
		}
		changed := q.changed
		q.mu.Unlock()
		select {
		case <-changed:
		case <-ctx.Done():
		}
		q.mu.Lock()
	}
}

func (q *executionQueue) available() bool {
	return q.active < min(baseScriptExecutions+q.slow, maxScriptExecutions)
}

// A slow execution lends one temporary slot until it finishes. The hard limit
// still counts every running VM, including slow executions and their replacements.
func (q *executionQueue) start() func() {
	q.active++
	released, slow := false, false
	timer := time.AfterFunc(slowScriptThreshold, func() {
		q.mu.Lock()
		defer q.mu.Unlock()
		if !released {
			slow = true
			q.slow++
			q.notify()
		}
	})
	return func() {
		q.mu.Lock()
		defer q.mu.Unlock()
		if released {
			return
		}
		released = true
		timer.Stop()
		q.active--
		if slow {
			q.slow--
		}
		q.notify()
	}
}

func (q *executionQueue) notify() {
	close(q.changed)
	q.changed = make(chan struct{})
}
