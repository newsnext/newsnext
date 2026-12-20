package requestpolicy

import (
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync/atomic"
	"syscall"
	"testing"
	"testing/synctest"
	"time"
)

func TestRetryDelay(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		for value, want := range map[string]time.Duration{
			"86400": 24 * time.Hour, "-1": 0, "0.25": 250 * time.Millisecond,
			time.Now().UTC().Add(time.Hour).Format(http.TimeFormat):  time.Hour,
			time.Now().UTC().Add(-time.Hour).Format(http.TimeFormat): 0,
		} {
			if delay := retryDelay(parseRetryAfter(value), 0); delay != want {
				t.Fatalf("Retry-After %q: got %v, want %v", value, delay, want)
			}
		}
		for _, value := range []string{"", "invalid", "NaN", "Infinity"} {
			if !parseRetryAfter(value).IsZero() {
				t.Fatalf("Invalid Retry-After %q was accepted", value)
			}
		}
		for attempt := range MaxRetries {
			if delay := retryDelay(time.Time{}, attempt); delay < 0 || delay > 10*time.Second {
				t.Fatalf("Backoff after attempt %d: %v", attempt, delay)
			}
		}
	})
}

func TestDeferLongRetryAfter(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		ctx, retryAfter := TrackRetryAfter(t.Context())
		start := time.Now()
		for _, test := range []struct {
			status, retries int
			header          string
			deadline, want  time.Duration
		}{
			{429, DefaultRetries, "5", 4 * time.Second, 5 * time.Second},
			{503, DefaultRetries, "120", time.Minute, 120 * time.Second},
			{429, 0, start.UTC().Add(time.Hour).Format(http.TimeFormat), time.Minute, time.Hour},
			{429, MaxRetries, "90", time.Minute, time.Hour},
		} {
			call, cancel := context.WithTimeout(ctx, test.deadline)
			r := httptest.NewRequestWithContext(call, "GET", "/", nil)
			calls := 0
			res, err := (Options{Timeout: DefaultTimeout}).Do(r, func(r *http.Request) (*http.Response, error) {
				calls++
				return &http.Response{StatusCode: test.status, Header: http.Header{"Retry-After": {test.header}},
					Body: io.NopCloser(strings.NewReader("busy"))}, nil
			}, test.retries)
			if err != nil || calls != 1 || time.Since(start) != 0 || retryAfter.Deadline().Sub(start) != test.want {
				cancel()
				t.Fatalf("Retry-After %q: calls=%d elapsed=%v latest=%v err=%v", test.header, calls, time.Since(start), retryAfter.Deadline(), err)
			}
			body, err := io.ReadAll(res.Body)
			res.Body.Close()
			cancel()
			if err != nil || string(body) != "busy" {
				t.Fatal("Final response unavailable", err)
			}
		}
	})
}

func TestShortRetryAfter(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		ctx, retryAfter := TrackRetryAfter(t.Context())
		r := httptest.NewRequestWithContext(ctx, "GET", "/", nil)
		start := time.Now()
		calls := 0
		res, err := Standard(func(*http.Request) (*http.Response, error) {
			calls++
			if calls == 1 {
				return &http.Response{StatusCode: 429, Header: http.Header{"Retry-After": {"2"}}}, nil
			}
			return &http.Response{StatusCode: 200}, nil
		})(r, Options{Timeout: DefaultTimeout})
		if err != nil || res.StatusCode != 200 || calls != 2 || time.Since(start) != 2*time.Second || !retryAfter.Deadline().IsZero() {
			t.Fatal(calls, time.Since(start), retryAfter.Deadline(), err)
		}
		res.Body.Close()
	})
}

func TestFinalResponseAndAttemptLifetime(t *testing.T) {
	for _, retries := range []int{0, MaxRetries} {
		attempts := 0
		var active context.Context
		request := httptest.NewRequestWithContext(t.Context(), "GET", "/", nil)
		response, err := (Options{Timeout: DefaultTimeout}).Do(request, func(r *http.Request) (*http.Response, error) {
			if active != nil && active.Err() == nil {
				t.Fatal("Previous attempt still active")
			}
			active = r.Context()
			attempts++
			return &http.Response{
				StatusCode: 503,
				Header:     http.Header{"Retry-After": {"0"}},
				Body:       io.NopCloser(strings.NewReader("busy")),
			}, nil
		}, retries)
		if err != nil || attempts != retries+1 || response.StatusCode != 503 || active.Err() != nil {
			t.Fatal(attempts, response, err)
		}
		data, err := io.ReadAll(response.Body)
		response.Body.Close()
		if err != nil || string(data) != "busy" || active.Err() == nil {
			t.Fatal(string(data), err, active.Err())
		}
	}
}

func TestAttemptDeadline(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		for _, timeout := range []time.Duration{0, DefaultTimeout} {
			request := httptest.NewRequestWithContext(t.Context(), "GET", "/", nil)
			response, err := (Options{Timeout: timeout}).Do(request, func(r *http.Request) (*http.Response, error) {
				return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader("ok"))}, nil
			}, DefaultRetries)
			if err != nil {
				t.Fatal(err)
			}
			time.Sleep(2 * DefaultTimeout)
			_, err = io.ReadAll(response.Body)
			response.Body.Close()
			if timeout == 0 && err != nil || timeout > 0 && !errors.Is(err, context.DeadlineExceeded) {
				t.Fatal(timeout, err)
			}
		}
	})
}

func TestTransportCleanup(t *testing.T) {
	request := httptest.NewRequestWithContext(t.Context(), "GET", "/", nil)
	var attempt context.Context
	reader, writer := io.Pipe()
	writer.Close()
	response, err := (Options{Timeout: DefaultTimeout}).Do(request, func(r *http.Request) (*http.Response, error) {
		attempt = r.Context()
		return &http.Response{Body: reader}, context.Canceled
	}, DefaultRetries)
	if response != nil || !errors.Is(err, context.Canceled) || attempt.Err() == nil {
		t.Fatal(response, err)
	}
	if _, err := reader.Read(nil); !errors.Is(err, io.ErrClosedPipe) {
		t.Fatal("Failed response body left open", err)
	}
	response, err = (Options{Timeout: DefaultTimeout}).Do(request, func(r *http.Request) (*http.Response, error) {
		attempt = r.Context()
		return &http.Response{StatusCode: 204}, nil
	}, DefaultRetries)
	if err != nil || response.Body != http.NoBody || attempt.Err() == nil {
		t.Fatal(response, err)
	}
}

type transportFailure bool

func (e transportFailure) Error() string   { return "transport failure" }
func (e transportFailure) Retryable() bool { return bool(e) }

func TestTransportErrors(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		denied := errors.Join(transportFailure(false), io.EOF)
		for _, test := range []struct {
			err      error
			attempts int
		}{
			{denied, 1}, {transportFailure(true), DefaultRetries + 1}, {context.Canceled, 1}, {context.DeadlineExceeded, 1},
			{errors.New("invalid request"), 1}, {&net.DNSError{IsNotFound: true}, 1},
			{&net.DNSError{IsTemporary: true}, DefaultRetries + 1},
			{&net.OpError{Op: "read", Err: syscall.ECONNRESET}, DefaultRetries + 1},
			{os.ErrDeadlineExceeded, 1}, {io.ErrUnexpectedEOF, DefaultRetries + 1},
		} {
			attempts := 0
			request := httptest.NewRequestWithContext(t.Context(), "GET", "/", nil)
			_, err := (Options{Timeout: DefaultTimeout}).Do(request, func(*http.Request) (*http.Response, error) {
				attempts++
				return nil, test.err
			}, DefaultRetries)
			if err != test.err || attempts != test.attempts {
				t.Fatal(test, attempts, err)
			}
		}
	})
}

type trackedBody struct {
	io.ReadCloser
	closes atomic.Int32
}

func (b *trackedBody) Close() error {
	b.closes.Add(1)
	return b.ReadCloser.Close()
}

func TestAbandonedResponses(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		for _, timeout := range []time.Duration{0, DefaultTimeout} {
			for _, reading := range []bool{false, true} {
				ctx, cancel := context.WithCancel(t.Context())
				request := httptest.NewRequestWithContext(ctx, "GET", "/", nil)
				reader, writer := io.Pipe()
				body := &trackedBody{ReadCloser: reader}
				response, err := (Options{Timeout: timeout}).Do(request, func(*http.Request) (*http.Response, error) {
					return &http.Response{StatusCode: 200, Body: body}, nil
				}, DefaultRetries)
				if err != nil {
					cancel()
					t.Fatal(err)
				}
				result := make(chan error, 1)
				read := func() {
					_, err := io.ReadAll(response.Body)
					result <- err
				}
				if reading {
					go read()
					synctest.Wait()
				}
				want := context.Canceled
				if timeout > 0 {
					time.Sleep(timeout)
					want = context.DeadlineExceeded
				} else {
					cancel()
				}
				synctest.Wait()
				cancel()
				if count := body.closes.Load(); count != 1 {
					t.Fatalf("Timeout %v, reading %t: %d automatic closes", timeout, reading, count)
				}
				if !reading {
					read()
				}
				if err := <-result; !errors.Is(err, want) {
					t.Fatal(err, want)
				}
				writer.Close()
				response.Body.Close()
				if body.closes.Load() != 1 {
					t.Fatal("Consumer closed the underlying stream twice")
				}
			}
		}
	})
}

func TestCloseRacingCancellation(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	request := httptest.NewRequestWithContext(ctx, "GET", "/", nil)
	body := &trackedBody{ReadCloser: io.NopCloser(strings.NewReader("body"))}
	response, err := (Options{Timeout: DefaultTimeout}).Do(request, func(*http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 200, Body: body}, nil
	}, DefaultRetries)
	if err != nil {
		t.Fatal(err)
	}
	closed := make(chan error, 2)
	for range 2 {
		go func() { closed <- response.Body.Close() }()
	}
	cancel()
	if err := errors.Join(<-closed, <-closed); err != nil || body.closes.Load() != 1 {
		t.Fatal("Concurrent response cleanup failed")
	}
}

func TestNoDispatchClosesRequest(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	for _, test := range []struct {
		ctx     context.Context
		retries int
	}{{ctx, 0}, {t.Context(), -1}, {t.Context(), MaxRetries + 1}} {
		body := &trackedBody{ReadCloser: io.NopCloser(strings.NewReader("payload"))}
		request := httptest.NewRequestWithContext(test.ctx, "POST", "/", body)
		if _, err := (Options{Timeout: DefaultTimeout}).Do(request, nil, test.retries); err == nil || body.closes.Load() != 1 {
			t.Fatal("Rejected request body left open", err)
		}
	}
}

func TestInvalidResponses(t *testing.T) {
	request := httptest.NewRequestWithContext(t.Context(), "GET", "/", nil)
	body := &trackedBody{ReadCloser: io.NopCloser(strings.NewReader(""))}
	for _, invalid := range []*http.Response{nil, {StatusCode: 600, Body: body}} {
		attempts := 0
		response, err := (Options{Timeout: DefaultTimeout}).Do(request, func(*http.Request) (*http.Response, error) {
			attempts++
			return invalid, nil
		}, DefaultRetries)
		if attempts != 1 || err == nil || response != nil {
			t.Fatal(attempts, response, err)
		}
	}
	if body.closes.Load() != 1 {
		t.Fatal("Invalid response body left open")
	}
}

func TestNoReplayOfGETBody(t *testing.T) {
	request := httptest.NewRequestWithContext(t.Context(), "GET", "/", strings.NewReader("single-use"))
	attempts := 0
	response, err := (Options{Timeout: DefaultTimeout}).Do(request, func(r *http.Request) (*http.Response, error) {
		attempts++
		r.Body.Close()
		return &http.Response{StatusCode: 503, Header: http.Header{"Retry-After": {"0"}}}, nil
	}, DefaultRetries)
	if attempts != 1 || err != nil || response.StatusCode != 503 {
		t.Fatal(attempts, response, err)
	}
	response.Body.Close()
}

func TestCancelWhileWaiting(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()
		request := httptest.NewRequestWithContext(ctx, "GET", "/", nil)
		start := time.Now()
		time.AfterFunc(time.Second, cancel)
		var attempt context.Context
		_, err := (Options{Timeout: DefaultTimeout}).Do(request, func(r *http.Request) (*http.Response, error) {
			attempt = r.Context()
			return &http.Response{StatusCode: 429, Header: http.Header{"Retry-After": {"10"}}}, nil
		}, DefaultRetries)
		if !errors.Is(err, context.Canceled) || attempt.Err() == nil || time.Since(start) != time.Second {
			t.Fatal(err, attempt.Err(), time.Since(start))
		}
	})
}
