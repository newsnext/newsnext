package server

import (
	"context"
	"sync"
)

type sharedWorkCall[T any] struct {
	done     chan struct{}
	cancel   context.CancelFunc
	waiters  int
	finished bool
	value    T
	err      error
}

// Shared work belongs to its remaining callers, not the first HTTP request.
// Request values are retained; cancellation and deadlines remain per waiter.
type sharedWork[T any] struct {
	mu      sync.Mutex
	pending map[string]*sharedWorkCall[T]
	workers sync.WaitGroup
}

func (g *sharedWork[T]) do(ctx, lifetime context.Context, key string, run func(context.Context) (T, error)) (T, error) {
	var zero T
	if err := ctx.Err(); err != nil {
		return zero, err
	}
	if err := lifetime.Err(); err != nil {
		return zero, err
	}
	g.mu.Lock()
	call := g.pending[key]
	if call == nil {
		if g.pending == nil {
			g.pending = map[string]*sharedWorkCall[T]{}
		}
		shared, cancel := context.WithCancel(context.WithoutCancel(ctx))
		stop := context.AfterFunc(lifetime, cancel)
		call = &sharedWorkCall[T]{done: make(chan struct{}), cancel: cancel}
		g.pending[key] = call
		g.workers.Add(1)
		go func(call *sharedWorkCall[T]) {
			defer g.workers.Done()
			defer cancel()
			defer stop()
			value, err := run(shared)
			g.mu.Lock()
			call.value, call.err, call.finished = value, err, true
			if g.pending[key] == call {
				delete(g.pending, key)
			}
			close(call.done)
			g.mu.Unlock()
		}(call)
	}
	call.waiters++
	g.mu.Unlock()
	defer func() {
		g.mu.Lock()
		call.waiters--
		cancel := call.waiters == 0 && !call.finished
		if cancel && g.pending[key] == call {
			delete(g.pending, key)
		}
		g.mu.Unlock()
		if cancel {
			call.cancel()
		}
	}()
	select {
	case <-ctx.Done():
		return zero, ctx.Err()
	case <-call.done:
		if err := ctx.Err(); err != nil {
			return zero, err
		}
		return call.value, call.err
	}
}

func (g *sharedWork[T]) wait() { g.workers.Wait() }
