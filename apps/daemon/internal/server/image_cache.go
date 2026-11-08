package server

import (
	"container/list"
	"context"
	"sync"
	"time"
)

const imageCacheEntries = 128
const imageCacheBytes = 32 << 20
const imagePendingLimit = 64
const imageTimeout = 30 * time.Second
const imageCacheTTL = 5 * time.Minute

type imageResult struct {
	body    []byte
	kind    string
	expires time.Time
}
type imageCacheEntry struct {
	key    string
	result imageResult
	err    error
}
type imageCall struct {
	done    chan struct{}
	cancel  context.CancelFunc
	waiters int
	result  imageResult
	err     error
}
type imageCache struct {
	mu      sync.Mutex
	entries map[string]*list.Element
	order   list.List
	bytes   int
	pending map[string]*imageCall
}

func (c *imageCache) load(ctx, parent context.Context, key string, fetch func(context.Context) (imageResult, error)) (imageResult, error) {
	if err := ctx.Err(); err != nil {
		return imageResult{}, err
	}
	c.mu.Lock()
	if c.entries == nil {
		c.entries = map[string]*list.Element{}
		c.pending = map[string]*imageCall{}
	}
	if entry := c.entries[key]; entry != nil {
		value := entry.Value.(imageCacheEntry)
		if time.Now().Before(value.result.expires) {
			c.order.MoveToFront(entry)
			c.mu.Unlock()
			return value.result, value.err
		}
		c.remove(entry)
	}
	call := c.pending[key]
	if call == nil {
		if len(c.pending) >= imagePendingLimit {
			c.mu.Unlock()
			return imageResult{}, fail("OVERLOADED", "Too many image requests")
		}
		shared, cancel := context.WithTimeout(parent, imageTimeout)
		call = &imageCall{done: make(chan struct{}), cancel: cancel}
		c.pending[key] = call
		go func() {
			defer cancel()
			result, err := fetch(shared)
			c.mu.Lock()
			defer c.mu.Unlock()
			call.result, call.err = result, err
			if c.pending[key] == call {
				delete(c.pending, key)
				if shared.Err() == nil && call.waiters > 0 && time.Now().Before(result.expires) && len(result.body) <= imageCacheBytes {
					entry := c.order.PushFront(imageCacheEntry{key, result, err})
					c.entries[key] = entry
					c.bytes += len(result.body)
					for c.order.Len() > imageCacheEntries || c.bytes > imageCacheBytes {
						c.remove(c.order.Back())
					}
				}
			}
			close(call.done)
		}()
	}
	call.waiters++
	c.mu.Unlock()
	defer func() {
		c.mu.Lock()
		defer c.mu.Unlock()
		call.waiters--
		if call.waiters == 0 {
			if c.pending[key] == call {
				delete(c.pending, key)
			}
			call.cancel()
		}
	}()
	select {
	case <-ctx.Done():
		return imageResult{}, ctx.Err()
	case <-call.done:
		return call.result, call.err
	}
}
func (c *imageCache) remove(entry *list.Element) {
	value := entry.Value.(imageCacheEntry)
	c.bytes -= len(value.result.body)
	delete(c.entries, value.key)
	c.order.Remove(entry)
}
