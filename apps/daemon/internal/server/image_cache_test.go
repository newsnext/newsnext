package server

import (
	"context"
	"fmt"
	"sync/atomic"
	"testing"
	"time"
)

func TestImageCacheCancellationAndReuse(t *testing.T) {
	var cache imageCache
	var calls atomic.Int32
	started, released := make(chan struct{}), make(chan struct{})
	fetch := func(ctx context.Context) (imageResult, error) {
		calls.Add(1)
		close(started)
		select {
		case <-released:
			return imageResult{body: []byte("ok"), expires: time.Now().Add(time.Minute)}, nil
		case <-ctx.Done():
			return imageResult{}, ctx.Err()
		}
	}
	ctx, cancel := context.WithCancel(context.Background())
	first, second := make(chan error, 1), make(chan error, 1)
	go func() { _, err := cache.load(ctx, context.Background(), "shared", fetch); first <- err }()
	<-started
	go func() {
		_, err := cache.load(context.Background(), context.Background(), "shared", fetch)
		second <- err
	}()
	deadline := time.Now().Add(time.Second)
	for {
		cache.mu.Lock()
		waiters := cache.pending["shared"].waiters
		cache.mu.Unlock()
		if waiters == 2 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("Second caller did not join")
		}
		time.Sleep(time.Millisecond)
	}
	cancel()
	if err := <-first; err == nil {
		t.Fatal("Canceled waiter succeeded")
	}
	close(released)
	if err := <-second; err != nil {
		t.Fatal("One canceled waiter canceled shared fetch", err)
	}
	if _, err := cache.load(context.Background(), context.Background(), "shared", fetch); err != nil || calls.Load() != 1 {
		t.Fatal("Completed image was not reused", err, calls.Load())
	}
	// With no remaining waiter, cancel immediately and do not cache the result.
	ctx, cancel = context.WithCancel(context.Background())
	started = make(chan struct{})
	upstreamCanceled := make(chan struct{})
	go func() {
		_, err := cache.load(ctx, context.Background(), "canceled", func(ctx context.Context) (imageResult, error) {
			close(started)
			<-ctx.Done()
			close(upstreamCanceled)
			return imageResult{}, ctx.Err()
		})
		first <- err
	}()
	<-started
	cancel()
	<-first
	select {
	case <-upstreamCanceled:
	case <-time.After(time.Second):
		t.Fatal("Unobserved fetch was not canceled")
	}
}

func TestImageCacheBoundsExpiryAndOverload(t *testing.T) {
	var cache imageCache
	load := func(key string, size int, expiry time.Time) {
		t.Helper()
		_, err := cache.load(context.Background(), context.Background(), key, func(context.Context) (imageResult, error) {
			return imageResult{body: make([]byte, size), expires: expiry}, nil
		})
		if err != nil {
			t.Fatal(err)
		}
	}
	for index := range imageCacheEntries + 1 {
		load(fmt.Sprint(index), 1, time.Now().Add(time.Minute))
	}
	if cache.order.Len() != imageCacheEntries || cache.entries["0"] != nil {
		t.Fatal("Entry bound or LRU eviction failed")
	}
	for index := range 3 {
		load(fmt.Sprintf("large%d", index), 16<<20, time.Now().Add(time.Minute))
	}
	if cache.bytes > imageCacheBytes || cache.entries["large0"] != nil {
		t.Fatal("Byte bound failed", cache.bytes)
	}
	load("expired", 1, time.Now().Add(-time.Second))
	if cache.entries["expired"] != nil {
		t.Fatal("Expired/no-store response was cached")
	}
	cache.mu.Lock()
	for index := range imagePendingLimit {
		cache.pending[fmt.Sprint(index)] = &imageCall{}
	}
	cache.mu.Unlock()
	_, err := cache.load(context.Background(), context.Background(), "overflow", func(context.Context) (imageResult, error) {
		t.Error("Overloaded fetch started")
		return imageResult{}, nil
	})
	if err == nil || errorValue(err).Code != "OVERLOADED" {
		t.Fatal("Pending image requests were unbounded", err)
	}
	_, err = cache.loadUncached(context.Background(), func(context.Context) (imageResult, error) {
		t.Error("Overloaded credentialed fetch started")
		return imageResult{}, nil
	})
	if err == nil || errorValue(err).Code != "OVERLOADED" {
		t.Fatal("Credentialed image requests bypassed the pending limit", err)
	}
}
