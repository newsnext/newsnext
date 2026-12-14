package server

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
	"testing/synctest"
	"time"
)

func TestRequestHostname(t *testing.T) {
	for _, test := range []struct{ address, hostname string }{
		{"https://EXAMPLE.test.:443/items", "example.test"},
		{"http://example.test:8080/items", "example.test"},
		{"https://bücher.test/items", "xn--bcher-kva.test"},
		{"http://[::1]:8080/items", "::1"},
		{"http://[::ffff:127.0.0.1]/items", "127.0.0.1"},
	} {
		actual, err := requestHostname(test.address)
		if err != nil || actual != test.hostname {
			t.Fatalf("Hostname %s: %s %v", test.address, actual, err)
		}
	}
	for _, address := range []string{"/relative", "http://", "file:///tmp/items"} {
		if _, err := requestHostname(address); err == nil {
			t.Fatalf("Invalid request accepted: %s", address)
		}
	}
}

func TestRequestQueueConcurrencyAndDomains(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		queue := newRequestQueue(t.Context(), requestPolicy{concurrency: 1, limit: 10, window: time.Second})
		release, err := queue.acquire(t.Context(), "https://example.test/items")
		if err != nil {
			t.Fatal(err)
		}
		admitted := make(chan func(), 1)
		go func() {
			done, err := queue.acquire(t.Context(), "http://EXAMPLE.test:8080/items")
			if err != nil {
				t.Error(err)
				return
			}
			admitted <- done
		}()
		synctest.Wait()
		select {
		case done := <-admitted:
			done()
			t.Fatal("Same hostname exceeded concurrency")
		default:
		}
		other, err := queue.acquire(t.Context(), "https://other.test/items")
		if err != nil {
			t.Fatal(err)
		}
		other()
		release()
		release()
		(<-admitted)()
	})
}

func TestRequestQueueRollingWindow(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		queue := newRequestQueue(t.Context(), requestPolicy{concurrency: 2, limit: 2, window: 100 * time.Millisecond})
		for range 2 {
			release, err := queue.acquire(t.Context(), "https://example.test/items")
			if err != nil {
				t.Fatal(err)
			}
			release()
			time.Sleep(25 * time.Millisecond)
		}
		admitted := make(chan time.Time, 2)
		for range 2 {
			go func() {
				release, err := queue.acquire(t.Context(), "https://example.test/items")
				if err != nil {
					t.Error(err)
					return
				}
				admitted <- time.Now()
				release()
			}()
		}
		synctest.Wait()
		started := time.Now().Add(-50 * time.Millisecond)
		first, second := <-admitted, <-admitted
		if first.Sub(started) != 100*time.Millisecond || second.Sub(started) != 125*time.Millisecond {
			t.Fatalf("Rolling window reset too early: %s %s", first.Sub(started), second.Sub(started))
		}
	})
}

func TestRequestQueueImagePolicyHasNoStartInterval(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		queue := newRequestQueue(t.Context(), imageRequestPolicy)
		started := time.Now()
		for range 12 {
			release, err := queue.acquire(t.Context(), "https://image.test/avatar.png")
			if err != nil {
				t.Fatal(err)
			}
			release()
		}
		if elapsed := time.Since(started); elapsed != 0 {
			t.Fatalf("Images inherited a request start interval: %s", elapsed)
		}
	})
}

func TestRequestQueueCancellationAndShutdown(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		server, stop := context.WithCancel(t.Context())
		defer stop()
		queue := newRequestQueue(server, requestPolicy{concurrency: 1, limit: 2, window: time.Second})
		release, err := queue.acquire(t.Context(), "https://example.test/items")
		if err != nil {
			t.Fatal(err)
		}
		defer release()
		canceled, cancel := context.WithCancel(t.Context())
		finished := make(chan error, 2)
		go func() {
			_, err := queue.acquire(canceled, "https://example.test/items")
			finished <- err
		}()
		synctest.Wait()
		cancel()
		if !errors.Is(<-finished, context.Canceled) {
			t.Fatal("Canceled request stayed queued")
		}
		go func() {
			_, err := queue.acquire(t.Context(), "https://example.test/items")
			finished <- err
		}()
		synctest.Wait()
		stop()
		if !errors.Is(<-finished, context.Canceled) {
			t.Fatal("Shutdown did not cancel the queue")
		}
		if _, err := queue.acquire(t.Context(), "https://other.test/items"); !errors.Is(err, context.Canceled) {
			t.Fatal("Stopped queue admitted a request")
		}
	})
}

func TestRequestQueueBoundsAndRetention(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		server, stop := context.WithCancel(t.Context())
		defer stop()
		queue := newRequestQueue(server, requestPolicy{concurrency: 1, limit: 1, window: time.Second})
		for index := range maxRequestHosts {
			release, err := queue.acquire(t.Context(), fmt.Sprintf("https://host-%d.test/items", index))
			if err != nil {
				t.Fatal(err)
			}
			release()
		}
		if _, err := queue.acquire(t.Context(), "https://extra.test/items"); err == nil || errorValue(err).Code != "RPC_OVERLOADED" {
			t.Fatalf("Unexpired rate history was evicted: %v", err)
		}
		finished := make(chan error, maxQueuedRequests)
		for range maxQueuedRequests {
			go func() {
				_, err := queue.acquire(t.Context(), "https://host-0.test/items")
				finished <- err
			}()
		}
		synctest.Wait()
		if _, err := queue.acquire(t.Context(), "https://host-0.test/items"); err == nil || errorValue(err).Code != "RPC_OVERLOADED" {
			t.Fatalf("Queue capacity exceeded: %v", err)
		}
		stop()
		for range maxQueuedRequests {
			if !errors.Is(<-finished, context.Canceled) {
				t.Fatal("Shutdown left a queued request")
			}
		}
		queue = newRequestQueue(t.Context(), requestPolicy{concurrency: 1, limit: 1, window: time.Second})
		for index := range maxRequestHosts {
			release, err := queue.acquire(t.Context(), fmt.Sprintf("https://host-%d.test/items", index))
			if err != nil {
				t.Fatal(err)
			}
			release()
		}
		time.Sleep(time.Second)
		release, err := queue.acquire(t.Context(), "https://extra.test/items")
		if err != nil {
			t.Fatalf("Expired idle host was not evicted: %v", err)
		}
		release()
	})
}

type requestRoundTripper func(*http.Request) (*http.Response, error)

func (f requestRoundTripper) RoundTrip(request *http.Request) (*http.Response, error) {
	return f(request)
}

func TestRequestTransportBodyLifecycle(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		queue := newRequestQueue(t.Context(), requestPolicy{concurrency: 1, limit: 10, window: time.Second})
		transport := requestTransport{queue: queue, base: requestRoundTripper(func(*http.Request) (*http.Response, error) {
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader("body"))}, nil
		})}
		request, _ := http.NewRequestWithContext(t.Context(), "GET", "https://example.test/items", nil)
		first, err := transport.RoundTrip(request)
		if err != nil {
			t.Fatal(err)
		}
		admitted := make(chan *http.Response, 1)
		go func() {
			response, err := transport.RoundTrip(request)
			if err != nil {
				t.Error(err)
				return
			}
			admitted <- response
		}()
		synctest.Wait()
		select {
		case <-admitted:
			t.Fatal("Unread response body released concurrency")
		default:
		}
		if _, err := io.ReadAll(first.Body); err != nil {
			t.Fatal(err)
		}
		first.Body.Close()
		second := <-admitted
		second.Body.Close()
		last, err := transport.RoundTrip(request)
		if err != nil {
			t.Fatal(err)
		}
		last.Body.Close()
		canceled, cancel := context.WithCancel(t.Context())
		request = request.WithContext(canceled)
		unread, err := transport.RoundTrip(request)
		if err != nil {
			t.Fatal(err)
		}
		cancel()
		synctest.Wait()
		request = request.WithContext(t.Context())
		next, err := transport.RoundTrip(request)
		if err != nil {
			t.Fatal(err)
		}
		next.Body.Close()
		unread.Body.Close()
	})
}
