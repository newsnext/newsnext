package server

import (
	"context"
	"sync"
)

type browserRulePlan struct {
	rules    []any
	revision string
}

var emptyBrowserRulePlan = browserRulePlan{rules: []any{}, revision: fingerprint("browser-rules", []any{})}

// Keep a rule revision stable through response headers (including redirects),
// while allowing requests using that revision to run on different hostnames.
type browserRuleState struct {
	mu       sync.Mutex
	changed  chan struct{}
	revision string
	readers  int
	updating bool
}

func (r *browserRuleState) notify() {
	if r.changed != nil {
		close(r.changed)
	}
	r.changed = make(chan struct{})
}
func (b *browsers) acquireRules(ctx context.Context, lease *BrowserLease, plan browserRulePlan) (func(), error) {
	r := &lease.client.rules
	r.mu.Lock()
	if r.changed == nil {
		r.changed = make(chan struct{})
	}
	for {
		if err := ctx.Err(); err != nil {
			r.mu.Unlock()
			return nil, err
		}
		if !r.updating && r.revision == plan.revision {
			r.readers++
			r.mu.Unlock()
			return func() { r.mu.Lock(); r.readers--; r.notify(); r.mu.Unlock() }, nil
		}
		if !r.updating {
			r.updating = true
			for r.readers > 0 {
				changed := r.changed
				r.mu.Unlock()
				select {
				case <-changed:
				case <-ctx.Done():
				}
				r.mu.Lock()
				if ctx.Err() != nil {
					r.updating = false
					r.notify()
					r.mu.Unlock()
					return nil, ctx.Err()
				}
			}
			r.mu.Unlock()
			_, err := b.Execute(ctx, Object{"name": "browser.rules", "input": Object{"rules": plan.rules}}, lease, "")
			r.mu.Lock()
			r.updating = false
			r.revision = plan.revision
			if err != nil {
				// A canceled request or lost reply leaves the applied revision unknown.
				r.revision = ""
			}
			r.notify()
			if err != nil {
				r.mu.Unlock()
				return nil, err
			}
			continue
		}
		changed := r.changed
		r.mu.Unlock()
		select {
		case <-changed:
		case <-ctx.Done():
		}
		r.mu.Lock()
	}
}
