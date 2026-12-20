// Package requestpolicy shares HTTP timeouts and GET retries across loaders and scripts.
package requestpolicy

import (
	"context"
	"errors"
	"io"
	"math"
	"math/rand/v2"
	"net"
	"net/http"
	"strconv"
	"sync"
	"syscall"
	"time"
)

const (
	DefaultTimeout = 10 * time.Second
	DefaultRetries = 1
	MaxRetries     = 63
	maxRetryDelay  = 10 * time.Second
)

// Retry is nil until the request is routed. An explicit zero disables retries.
type Options struct {
	Timeout time.Duration
	Retry   *int
}

type Fetch func(*http.Request, Options) (*http.Response, error)
type Send func(*http.Request) (*http.Response, error)

// Standard applies the default policy to direct and browser fetches.
func Standard(send Send) Fetch {
	return func(r *http.Request, options Options) (*http.Response, error) {
		return options.Do(r, send, DefaultRetries)
	}
}

// Do re-enters send for each attempt so permission checks and scheduling still
// apply. The caller owns the final response body, including for non-2xx statuses.
// A zero timeout leaves only the caller's deadline in force.
func (o Options) Do(request *http.Request, send Send, retries int) (*http.Response, error) {
	if o.Retry != nil {
		retries = *o.Retry
	}
	timeout := o.Timeout
	ctx := request.Context()
	err := ctx.Err()
	if err == nil && (retries < 0 || retries > MaxRetries || timeout < 0) {
		err = errors.New("Invalid HTTP retry count or timeout")
	}
	if err != nil {
		if request.Body != nil {
			request.Body.Close()
		}
		return nil, err
	}
	// Only bodyless GETs are safe to send again without replaying a stream.
	if request.Method != http.MethodGet || (request.Body != nil && request.Body != http.NoBody) {
		retries = 0
	}
	for attempt := 0; ; attempt++ {
		response, err := sendAttempt(request, send, timeout)
		var retryAt time.Time
		if err != nil {
			if attempt == retries || !transient(err) {
				return nil, err
			}
		} else {
			switch response.StatusCode {
			case 429, 503:
				retryAt = parseRetryAfter(response.Header.Get("Retry-After"))
			case 500, 502, 504:
			default:
				return response, nil
			}
		}
		delay := retryDelay(retryAt, attempt)
		deadline, limited := ctx.Deadline()
		if attempt == retries || delay > maxRetryDelay || limited && delay >= time.Until(deadline) {
			// Leave the final response intact. A server-specified wait is a lower
			// bound, even if we cannot afford to wait inside this execution.
			if !retryAt.IsZero() {
				if hint, ok := ctx.Value(retryAfterKey{}).(*RetryAfter); ok {
					hint.record(retryAt)
				}
			}
			return response, err
		}
		if response != nil {
			// Release the hostname slot before waiting or resending.
			response.Body.Close()
		}
		select {
		case <-time.After(delay):
			if err := ctx.Err(); err != nil {
				return nil, err
			}
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
}

func transient(err error) bool {
	var timeout interface{ Timeout() bool }
	if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) ||
		(errors.As(err, &timeout) && timeout.Timeout()) {
		return false
	}
	// A browser may report a fetch failure for permissions or CORS. Retry
	// only if the transport has explicitly classified it as transient.
	var classified interface{ Retryable() bool }
	if errors.As(err, &classified) {
		return classified.Retryable()
	}
	var dns *net.DNSError
	if errors.As(err, &dns) {
		return dns.IsTemporary
	}
	// Do not retry unclassified errors such as invalid requests, certificates
	// or malformed responses.
	return errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) ||
		errors.Is(err, syscall.ECONNRESET) || errors.Is(err, syscall.ECONNABORTED) ||
		errors.Is(err, syscall.ECONNREFUSED) || errors.Is(err, syscall.EPIPE)
}

func sendAttempt(request *http.Request, send Send, timeout time.Duration) (*http.Response, error) {
	ctx := request.Context()
	cancel := func() {}
	if timeout > 0 {
		ctx, cancel = context.WithTimeout(ctx, timeout)
	}
	response, err := send(request.WithContext(ctx))
	if cause := ctx.Err(); cause != nil {
		err = cause
	} else if err == nil && (response == nil || response.StatusCode < 100 || response.StatusCode > 599) {
		err = errors.New("Invalid HTTP transport response")
	}
	if err != nil {
		cancel()
		if response != nil && response.Body != nil {
			response.Body.Close()
		}
		return nil, err
	}
	if response.Body == nil {
		response.Body = http.NoBody
	}
	if response.Body == http.NoBody {
		cancel()
	} else {
		// Even a consumer that never reads or closes its response must release
		// the transport when its context ends. Close can race the callback.
		body := &responseBody{ReadCloser: response.Body, ctx: ctx, cancel: cancel}
		body.stop = context.AfterFunc(ctx, body.close)
		response.Body = body
	}
	return response, nil
}

type responseBody struct {
	io.ReadCloser
	ctx    context.Context
	cancel context.CancelFunc
	stop   func() bool
	once   sync.Once
	err    error
}

func (body *responseBody) Read(p []byte) (int, error) {
	if cause := body.ctx.Err(); cause != nil {
		return 0, cause
	}
	n, err := body.ReadCloser.Read(p)
	if cause := body.ctx.Err(); cause != nil {
		return n, cause
	}
	return n, err
}

func (body *responseBody) close() {
	body.once.Do(func() { body.err = body.ReadCloser.Close() })
}

func (body *responseBody) Close() error {
	body.stop()
	body.cancel()
	body.close()
	return body.err
}

type retryAfterKey struct{}

// RetryAfter collects the latest server deadline across concurrent requests
// in one shared Feed load. Only a failed load needs to consult it.
type RetryAfter struct {
	mu     sync.Mutex
	latest time.Time
}

func TrackRetryAfter(ctx context.Context) (context.Context, *RetryAfter) {
	hint := new(RetryAfter)
	return context.WithValue(ctx, retryAfterKey{}, hint), hint
}

func (a *RetryAfter) record(at time.Time) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if at.After(a.latest) {
		a.latest = at
	}
}

func (a *RetryAfter) Deadline() time.Time {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.latest
}

func parseRetryAfter(value string) time.Time {
	if value == "" {
		return time.Time{}
	}
	// Accept fractional seconds too. Avoid duration overflow on very large values.
	if seconds, err := strconv.ParseFloat(value, 64); err == nil && !math.IsNaN(seconds) && !math.IsInf(seconds, 0) {
		seconds = max(0, min(seconds, float64(math.MaxInt64/int64(time.Second))))
		return time.Now().Add(time.Duration(seconds * float64(time.Second)))
	}
	at, _ := http.ParseTime(value)
	return at
}

func retryDelay(retryAt time.Time, attempt int) time.Duration {
	if !retryAt.IsZero() {
		return max(0, time.Until(retryAt))
	}
	// Six doublings already exceed the cap. Bound the shift before multiplying.
	return rand.N(min((300*time.Millisecond)<<min(attempt, 6), maxRetryDelay))
}
