package script

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"time"

	"github.com/MoeForge/moego/json"
	"github.com/MoeForge/moejs"
	"github.com/MoeForge/moejs/eventloop"
)

type SDKHandler func(context.Context, Object, func(any) error) error

type sdkStep struct {
	value any
	done  bool
	err   error
}

func hostFailure(err error) *Error {
	var failure *Error
	if errors.As(err, &failure) {
		return failure
	}
	return &Error{Code: "SCRIPT_HOST_FAILED", Message: err.Error()}
}

func sdkRequest(ctx context.Context, handler SDKHandler, input json.RawMessage) (any, error) {
	if handler == nil {
		return nil, fmt.Errorf("SDK transport is unavailable in this script")
	}
	var request Object
	if err := json.Unmarshal(input, &request); err != nil {
		return nil, err
	}
	if request["method"] == "history.export" {
		return nil, &Error{Code: "SDK_PROTOCOL_ERROR", Message: "History export requires a stream"}
	}
	var result any
	count := 0
	err := handler(ctx, request, func(value any) error {
		count++
		if count != 1 {
			return &Error{Code: "SDK_PROTOCOL_ERROR", Message: "Expected one SDK response"}
		}
		result = value
		return nil
	})
	if err != nil {
		return nil, err
	}
	if count != 1 {
		return nil, &Error{Code: "SDK_PROTOCOL_ERROR", Message: fmt.Sprintf("Expected one response, received %d", count)}
	}
	return result, nil
}

func sdkStream(ctx context.Context, loop *eventloop.Loop, handler SDKHandler) moejs.NativeFunc {
	rt := loop.Runtime()
	return moejs.NativeFunc(func(_ *moejs.Realm, _ moejs.Value, args []moejs.Value) (moejs.Value, error) {
		if handler == nil {
			return moejs.Undefined(), fmt.Errorf("SDK transport is unavailable in this script")
		}
		var request Object
		if err := json.Unmarshal([]byte(moejs.Arg(args, 0).String()), &request); err != nil {
			return moejs.Undefined(), err
		}
		streamCtx, cancel := context.WithCancel(ctx)
		pulls := make(chan chan sdkStep)
		finished := make(chan struct{})
		go func() {
			defer close(finished)
			pull := func() (chan sdkStep, error) {
				select {
				case reply := <-pulls:
					return reply, nil
				case <-streamCtx.Done():
					return nil, streamCtx.Err()
				}
			}
			reply, err := pull()
			if err != nil {
				return
			}
			err = handler(streamCtx, request, func(value any) error {
				select {
				case reply <- sdkStep{value: value}:
				case <-streamCtx.Done():
					return streamCtx.Err()
				}
				reply, err = pull()
				return err
			})
			if reply != nil {
				select {
				case reply <- sdkStep{done: true, err: err}:
				case <-streamCtx.Done():
				}
			}
		}()
		return rt.FromGo(Object{
			"close": moejs.NativeFunc(func(*moejs.Realm, moejs.Value, []moejs.Value) (moejs.Value, error) {
				cancel()
				return moejs.Undefined(), nil
			}),
			"next": moejs.NativeFunc(func(*moejs.Realm, moejs.Value, []moejs.Value) (moejs.Value, error) {
				promise, settle := loop.NewPromise()
				go func() {
					reply := make(chan sdkStep)
					step := sdkStep{done: true}
					select {
					case pulls <- reply:
						select {
						case step = <-reply:
						case <-streamCtx.Done():
							step.err = streamCtx.Err()
						}
					case <-finished:
					case <-streamCtx.Done():
						step.err = streamCtx.Err()
					}
					frame := Object{"done": step.done, "value": step.value}
					if step.err != nil {
						frame["error"] = hostFailure(step.err)
					}
					body, err := json.Marshal(frame)
					settle(func(rt *moejs.Runtime) (moejs.Value, error) {
						if err != nil {
							return moejs.Undefined(), err
						}
						return rt.ParseJSON(body)
					})
				}()
				return promise, nil
			}),
		})
	})
}

// App SDK requests, cancellation and streams share one transport per execution.
func installApplicationTransport(ctx context.Context, loop *eventloop.Loop, host Host) error {
	rt := loop.Runtime()
	pending := map[string]context.CancelFunc{}
	var pendingMu sync.Mutex
	return rt.SetGlobal("__newsnextTransport", Object{
		"call": moejs.NativeFunc(func(_ *moejs.Realm, _ moejs.Value, args []moejs.Value) (moejs.Value, error) {
			method := moejs.Arg(args, 0).String()
			if method != "sdk.request" && host.Call == nil {
				return moejs.Undefined(), errors.New("Host calls are unavailable in this script")
			}
			var params json.RawMessage
			if method == "sdk.request" {
				params = []byte(moejs.Arg(args, 1).String())
			} else {
				var err error
				params, err = rt.AppendJSON(nil, moejs.Arg(args, 1))
				if err != nil {
					return moejs.Undefined(), err
				}
			}
			id := moejs.Arg(args, 2).String()
			var timeout int64
			rt.ToGoInto(moejs.Arg(args, 3), &timeout)
			if timeout < 1 || timeout > 600000 {
				timeout = 60000
			}
			callCtx, stopCall := context.WithTimeout(ctx, time.Duration(timeout)*time.Millisecond)
			pendingMu.Lock()
			pending[id] = stopCall
			pendingMu.Unlock()
			promise, settle := loop.NewPromise()
			go func() {
				defer stopCall()
				defer func() { pendingMu.Lock(); delete(pending, id); pendingMu.Unlock() }()
				var value any
				var err error
				if method == "sdk.request" {
					value, err = sdkRequest(callCtx, host.SDK, params)
				} else {
					value, err = host.Call(callCtx, method, params)
				}
				envelope := Object{"result": value}
				if err != nil {
					envelope = Object{"error": hostFailure(err)}
				}
				b, encodeErr := json.Marshal(envelope)
				settle(func(rt *moejs.Runtime) (moejs.Value, error) {
					if encodeErr != nil {
						return moejs.Undefined(), encodeErr
					}
					return rt.ParseJSON(b)
				})
			}()
			return promise, nil
		}),
		"cancel": moejs.NativeFunc(func(_ *moejs.Realm, _ moejs.Value, args []moejs.Value) (moejs.Value, error) {
			pendingMu.Lock()
			cancel := pending[moejs.Arg(args, 0).String()]
			pendingMu.Unlock()
			if cancel != nil {
				cancel()
			}
			return moejs.Undefined(), nil
		}),
		"stream": sdkStream(ctx, loop, host.SDK),
	})
}
