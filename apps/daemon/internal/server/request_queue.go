package server

import (
	"context"
	"io"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"sync"
	"time"

	"golang.org/x/net/idna"
)

const (
	maxRequestHosts   = 256
	maxQueuedRequests = 64
)

type requestPolicy struct {
	concurrency int
	limit       int
	window      time.Duration
}

var defaultRequestPolicy = requestPolicy{concurrency: 1, limit: 1, window: 500 * time.Millisecond}

type hostRequestQueue struct {
	active  int
	starts  []time.Time
	waiters []chan struct{}
	changed chan struct{}
}

type requestQueue struct {
	ctx     context.Context
	policy  requestPolicy
	mu      sync.Mutex
	hosts   map[string]*hostRequestQueue
	waiting int
}

func newRequestQueue(ctx context.Context, policy requestPolicy) *requestQueue {
	if policy.concurrency < 1 || policy.limit < 0 || policy.window < 0 || (policy.limit == 0) != (policy.window == 0) {
		panic("Invalid HTTP request policy")
	}
	return &requestQueue{ctx: ctx, policy: policy, hosts: map[string]*hostRequestQueue{}}
}

func requestHostname(address string) (string, error) {
	parsed, err := url.Parse(address)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Hostname() == "" {
		return "", invalid("Request URL must be HTTP(S)")
	}
	host := strings.TrimSuffix(strings.ToLower(parsed.Hostname()), ".")
	if address, err := netip.ParseAddr(host); err == nil {
		return address.Unmap().String(), nil
	}
	host, err = idna.Lookup.ToASCII(host)
	if err != nil || host == "" {
		return "", invalid("Invalid request hostname")
	}
	return host, nil
}

func (q *requestQueue) acquire(ctx context.Context, address string) (func(), error) {
	hostname, err := requestHostname(address)
	if err != nil {
		return nil, err
	}
	q.mu.Lock()
	defer q.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if err := q.ctx.Err(); err != nil {
		return nil, err
	}
	now := time.Now()
	host := q.hosts[hostname]
	if host == nil {
		if len(q.hosts) >= maxRequestHosts {
			for name, candidate := range q.hosts {
				if candidate.active == 0 && len(candidate.waiters) == 0 && (len(candidate.starts) == 0 || !candidate.starts[len(candidate.starts)-1].Add(q.policy.window).After(now)) {
					delete(q.hosts, name)
					break
				}
			}
		}
		if len(q.hosts) >= maxRequestHosts {
			return nil, fail("RPC_OVERLOADED", "HTTP request host limit reached")
		}
		host = &hostRequestQueue{changed: make(chan struct{})}
		q.hosts[hostname] = host
	}
	q.prune(host, now)
	if len(host.waiters) == 0 && host.active < q.policy.concurrency && (q.policy.limit == 0 || len(host.starts) < q.policy.limit) {
		return q.start(ctx, host, now), nil
	}
	if q.waiting >= maxQueuedRequests {
		return nil, fail("RPC_OVERLOADED", "HTTP request queue is full")
	}
	ticket := make(chan struct{})
	host.waiters = append(host.waiters, ticket)
	q.waiting++
	for {
		err := ctx.Err()
		if err == nil {
			err = q.ctx.Err()
		}
		if err != nil {
			for index, waiting := range host.waiters {
				if waiting == ticket {
					host.waiters = append(host.waiters[:index], host.waiters[index+1:]...)
					break
				}
			}
			q.waiting--
			q.notify(host)
			return nil, err
		}
		now = time.Now()
		q.prune(host, now)
		var delay time.Duration
		if host.waiters[0] == ticket && host.active < q.policy.concurrency {
			if q.policy.limit == 0 || len(host.starts) < q.policy.limit {
				host.waiters = host.waiters[1:]
				q.waiting--
				return q.start(ctx, host, now), nil
			}
			delay = host.starts[0].Add(q.policy.window).Sub(now)
		}
		changed := host.changed
		q.mu.Unlock()
		var timer *time.Timer
		var elapsed <-chan time.Time
		if delay > 0 {
			timer = time.NewTimer(delay)
			elapsed = timer.C
		}
		select {
		case <-changed:
		case <-elapsed:
		case <-ctx.Done():
		case <-q.ctx.Done():
		}
		if timer != nil {
			timer.Stop()
		}
		q.mu.Lock()
	}
}

func (q *requestQueue) prune(host *hostRequestQueue, now time.Time) {
	for len(host.starts) > 0 && !host.starts[0].Add(q.policy.window).After(now) {
		host.starts = host.starts[1:]
	}
}

func (q *requestQueue) notify(host *hostRequestQueue) {
	close(host.changed)
	host.changed = make(chan struct{})
}

func (q *requestQueue) start(ctx context.Context, host *hostRequestQueue, now time.Time) func() {
	host.active++
	if q.policy.limit > 0 {
		host.starts = append(host.starts, now)
	}
	q.notify(host)
	var once sync.Once
	finish := func() {
		once.Do(func() {
			q.mu.Lock()
			defer q.mu.Unlock()
			host.active--
			q.notify(host)
		})
	}
	stopRequest := context.AfterFunc(ctx, finish)
	stopShutdown := context.AfterFunc(q.ctx, finish)
	return func() { stopRequest(); stopShutdown(); finish() }
}

type requestTransport struct {
	queue *requestQueue
	base  http.RoundTripper
}

func (t requestTransport) RoundTrip(request *http.Request) (*http.Response, error) {
	release, err := t.queue.acquire(request.Context(), request.URL.String())
	if err != nil {
		return nil, err
	}
	if timing, ok := request.Context().Value(requestTimingKey{}).(func(string)); ok {
		timing("request")
	}
	response, err := t.base.RoundTrip(request)
	if err != nil || response.Body == nil || response.Body == http.NoBody {
		release()
		return response, err
	}
	response.Body = &queuedResponseBody{ReadCloser: response.Body, release: release}
	return response, nil
}

type queuedResponseBody struct {
	io.ReadCloser
	release func()
}

func (b *queuedResponseBody) Read(buffer []byte) (int, error) {
	count, err := b.ReadCloser.Read(buffer)
	if err != nil {
		b.release()
	}
	return count, err
}

func (b *queuedResponseBody) Close() error {
	defer b.release()
	return b.ReadCloser.Close()
}
