package server

import (
	"context"
	"sort"
	"sync"
)

type browserRulePlan struct {
	rules    []any
	revision string
}

// Snapshot only resolved Sources. Resolving one Feed must not load other Sources.
func (c *catalog) RequestRules() browserRulePlan {
	c.mu.RLock()
	defer c.mu.RUnlock()
	unique := map[string]any{}
	for _, feed := range c.feeds {
		for _, rule := range array(feed["requestRules"]) {
			unique[canonical(rule)] = rule
		}
	}
	keys := make([]string, 0, len(unique))
	for key := range unique {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	rules := make([]any, 0, len(keys))
	for _, key := range keys {
		rules = append(rules, clone(object(unique[key])))
	}
	return browserRulePlan{rules: rules, revision: fingerprint("browser-rules", rules)}
}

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
