package script

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"path/filepath"
	"strings"
	"sync"
	"time"
	_ "time/tzdata"

	"github.com/MoeForge/moejs"
	"github.com/MoeForge/moejs/eventloop"
	"github.com/MoeForge/moejs/node"
	"github.com/MoeForge/moejs/webapi"
	"golang.org/x/net/html/charset"
)

type Object = map[string]any
type HostCall func(context.Context, string, json.RawMessage) (any, error)
type Host struct {
	Call  HostCall
	SDK   SDKHandler
	Fetch func(*http.Request) (*http.Response, error)
	RSS   func(context.Context, []byte) (any, error)
}
type Error struct {
	Code        string   `json:"code"`
	Message     string   `json:"message"`
	LoginURL    string   `json:"loginUrl,omitempty"`
	Diagnostics []Object `json:"diagnostics,omitempty"`
}

func (e *Error) Error() string { return e.Message }

type Result struct {
	Value          json.RawMessage
	Collected      Object
	Stdout, Stderr string
	Dependencies   map[string]string
}
type Engine struct {
	loader *Loader
	slots  chan struct{}
	queue  chan struct{}
	ctx    context.Context
	cancel context.CancelCauseFunc
}

func New(directory string) *Engine {
	ctx, cancel := context.WithCancelCause(context.Background())
	return &Engine{loader: NewLoader(directory), slots: make(chan struct{}, 4), queue: make(chan struct{}, 64), ctx: ctx, cancel: cancel}
}
func (e *Engine) Close() {
	e.cancel(errors.New("Script engine is closed"))
}

type depthKey struct{}

func (e *Engine) Run(ctx context.Context, method string, input any, directory string, host Host, client *http.Client, parseXML func(string) (any, error)) (Result, error) {
	ctx, cancel := context.WithCancelCause(ctx)
	defer cancel(nil)
	stopEngine := context.AfterFunc(e.ctx, func() { cancel(context.Cause(e.ctx)) })
	defer stopEngine()
	if err := context.Cause(e.ctx); err != nil {
		return Result{}, err
	}
	nested, _ := ctx.Value(depthKey{}).(bool)
	ctx = context.WithValue(ctx, depthKey{}, true)
	if nested {
		select {
		case e.slots <- struct{}{}:
			defer func() { <-e.slots }()
		default:
			return Result{}, &Error{Code: "RPC_OVERLOADED", Message: "Script execution is busy"}
		}
	} else {
		select {
		case e.slots <- struct{}{}:
			defer func() { <-e.slots }()
		default:
			select {
			case e.queue <- struct{}{}:
			default:
				return Result{}, &Error{Code: "RPC_OVERLOADED", Message: "Script execution queue is full"}
			}
			select {
			case e.slots <- struct{}{}:
				<-e.queue
				defer func() { <-e.slots }()
			case <-ctx.Done():
				<-e.queue
				return Result{}, ctx.Err()
			}
		}
	}

	if err := context.Cause(ctx); err != nil {
		return Result{}, err
	}
	loader := e.loader.Session(ctx)
	if directory == "" {
		directory = e.loader.Directory
	}
	imp := node.Importer(&moejs.Importer{Resolve: loader.Resolve, Meta: loader.Meta})
	rt := moejs.NewRuntime(moejs.Options{Importer: imp, MemoryLimit: 256 << 20})
	loop, err := eventloop.New(rt, eventloop.Options{})
	if err != nil {
		return Result{}, err
	}
	defer loop.Terminate()
	if host.Fetch != nil {
		var native http.RoundTripper
		if client != nil {
			native = client.Transport
			if native == nil {
				native = http.DefaultTransport
			}
		}
		configured := http.Client{}
		if client != nil {
			configured = *client
		}
		configured.Transport = scriptFetchTransport{native: native, host: host}
		client = &configured
	}
	web, err := webapi.Install(loop, webapi.Options{Client: client})
	if err != nil {
		return Result{}, err
	}
	defer web.Close()
	web.SetContext(ctx)
	stop := context.AfterFunc(ctx, func() { web.Close(); loop.Interrupt(context.Cause(ctx)) })
	defer stop()
	files, err := node.InstallLoop(loop, node.Options{Buffer: true, FS: &node.FSOptions{Root: filepath.VolumeName(directory) + string(filepath.Separator), Mount: filepath.VolumeName(directory) + string(filepath.Separator), Cwd: directory, Write: true}})
	if err != nil {
		return Result{}, err
	}
	defer files.Close()
	output := Result{}
	var outputSize int
	console := Object{}
	for _, level := range []string{"log", "info", "debug", "warn", "error"} {
		level := level
		console[level] = moejs.NativeFunc(func(_ *moejs.Realm, _ moejs.Value, args []moejs.Value) (moejs.Value, error) {
			parts := []string{}
			for _, arg := range args {
				if arg.IsString() {
					parts = append(parts, arg.String())
				} else {
					b, err := rt.AppendJSON(nil, arg)
					if err == nil {
						parts = append(parts, string(b))
					}
				}
			}
			line := strings.Join(parts, " ") + "\n"
			outputSize += len(line)
			if outputSize > 16*1024*1024 {
				return moejs.Undefined(), errors.New("JavaScript output exceeds 16 MiB")
			}
			if level == "warn" || level == "error" {
				output.Stderr += line
			} else {
				output.Stdout += line
			}
			return moejs.Undefined(), nil
		})
	}
	if err := rt.SetGlobal("console", console); err != nil {
		return Result{}, err
	}
	if err := rt.SetGlobal("__newsnextHost", Object{
		"decodeText": moejs.NativeFunc(func(_ *moejs.Realm, _ moejs.Value, args []moejs.Value) (moejs.Value, error) {
			var data []byte
			if err := rt.ToGoInto(moejs.Arg(args, 0), &data); err != nil {
				return moejs.Undefined(), err
			}
			label := moejs.Arg(args, 1).String()
			encoding, _ := charset.Lookup(label)
			if encoding == nil {
				return moejs.Undefined(), fmt.Errorf("Unsupported text encoding %q", label)
			}
			decoded, err := encoding.NewDecoder().Bytes(data)
			if err != nil {
				return moejs.Undefined(), err
			}
			return rt.FromGo(string(decoded))
		}),
		"random": moejs.NativeFunc(func(_ *moejs.Realm, _ moejs.Value, args []moejs.Value) (moejs.Value, error) {
			var size int
			if err := rt.ToGoInto(moejs.Arg(args, 0), &size); err != nil {
				return moejs.Undefined(), err
			}
			if size < 0 || size > 65536 {
				return moejs.Undefined(), errors.New("Random buffer exceeds 65536 bytes")
			}
			b := make([]byte, size)
			if _, err := rand.Read(b); err != nil {
				return moejs.Undefined(), err
			}
			return rt.FromGo(b)
		}),
		"digest": moejs.NativeFunc(func(_ *moejs.Realm, _ moejs.Value, args []moejs.Value) (moejs.Value, error) {
			name := moejs.Arg(args, 0).String()
			var data []byte
			if err := rt.ToGoInto(moejs.Arg(args, 1), &data); err != nil {
				return moejs.Undefined(), err
			}
			result, err := digest(name, data, nil)
			if err != nil {
				return moejs.Undefined(), err
			}
			return rt.FromGo(result)
		}),
		"hmac": moejs.NativeFunc(func(_ *moejs.Realm, _ moejs.Value, args []moejs.Value) (moejs.Value, error) {
			var data, key []byte
			if err := rt.ToGoInto(moejs.Arg(args, 1), &data); err != nil {
				return moejs.Undefined(), err
			}
			if err := rt.ToGoInto(moejs.Arg(args, 2), &key); err != nil {
				return moejs.Undefined(), err
			}
			if key == nil {
				key = []byte{}
			}
			result, err := digest(moejs.Arg(args, 0).String(), data, key)
			if err != nil {
				return moejs.Undefined(), err
			}
			return rt.FromGo(result)
		}),
		"timingSafeEqual": moejs.NativeFunc(func(_ *moejs.Realm, _ moejs.Value, args []moejs.Value) (moejs.Value, error) {
			var left, right []byte
			if err := rt.ToGoInto(moejs.Arg(args, 0), &left); err != nil {
				return moejs.Undefined(), err
			}
			if err := rt.ToGoInto(moejs.Arg(args, 1), &right); err != nil {
				return moejs.Undefined(), err
			}
			if len(left) != len(right) {
				return moejs.Undefined(), errors.New("Input buffers must have the same byte length")
			}
			return moejs.Bool(subtle.ConstantTimeCompare(left, right) == 1), nil
		}),
		"parseXml": moejs.NativeFunc(func(_ *moejs.Realm, _ moejs.Value, args []moejs.Value) (moejs.Value, error) {
			arg := moejs.Arg(args, 0)
			data := arg.String()
			if !arg.IsString() {
				var bytes []byte
				if err := rt.ToGoInto(arg, &bytes); err != nil {
					return moejs.Undefined(), err
				}
				data = string(bytes)
			}
			value, err := parseXML(data)
			if err != nil {
				return moejs.Undefined(), err
			}
			b, err := json.Marshal(value)
			if err != nil {
				return moejs.Undefined(), err
			}
			return rt.ParseJSON(b)
		}),
	}); err != nil {
		return Result{}, err
	}
	bootstrap, err := moejs.CompileScript("host-crypto", `globalThis.crypto={getRandomValues(array){if(!ArrayBuffer.isView(array)||array instanceof Float32Array||array instanceof Float64Array)throw new TypeError("Expected integer typed array");new Uint8Array(array.buffer,array.byteOffset,array.byteLength).set(__newsnextHost.random(array.byteLength));return array},randomUUID(){const b=new Uint8Array(16);this.getRandomValues(b);b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;const s=Array.from(b,v=>v.toString(16).padStart(2,"0")).join("");return s.slice(0,8)+"-"+s.slice(8,12)+"-"+s.slice(12,16)+"-"+s.slice(16,20)+"-"+s.slice(20)},subtle:{async digest(algorithm,data){return new Uint8Array(__newsnextHost.digest(typeof algorithm==="string"?algorithm:algorithm.name,new Uint8Array(data.buffer??data,data.byteOffset??0,data.byteLength))).buffer}}};`)
	if err != nil {
		return Result{}, err
	}
	if _, err := rt.RunScript(bootstrap); err != nil {
		return Result{}, err
	}
	pending := map[string]context.CancelFunc{}
	var pendingMu sync.Mutex
	if err := rt.SetGlobal("__sdkCancel", moejs.NativeFunc(func(_ *moejs.Realm, _ moejs.Value, args []moejs.Value) (moejs.Value, error) {
		pendingMu.Lock()
		cancel := pending[moejs.Arg(args, 0).String()]
		pendingMu.Unlock()
		if cancel != nil {
			cancel()
		}
		return moejs.Undefined(), nil
	})); err != nil {
		return Result{}, err
	}
	if err := rt.SetGlobal("__sdkCall", moejs.NativeFunc(func(_ *moejs.Realm, _ moejs.Value, args []moejs.Value) (moejs.Value, error) {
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
	})); err != nil {
		return Result{}, err
	}
	if err := installSDK(ctx, loop, host.SDK); err != nil {
		return Result{}, err
	}
	entry := "script-executor.js"
	if method != "execute" {
		entry = "source-executor.js"
	}
	module, err := loader.Module(filepath.Join(e.loader.Directory, entry))
	if err != nil {
		return Result{}, err
	}
	module, err = moejs.Link(module, node.Resolver(loader.Resolve))
	if err != nil {
		return Result{}, err
	}
	if err := rt.Load(module); err != nil && !errors.Is(err, moejs.ErrModulePending) {
		return Result{}, err
	}
	arg, err := rt.FromGo(input)
	if err != nil {
		return Result{}, err
	}
	fn, ok := rt.Export(method)
	if !ok {
		return Result{}, fmt.Errorf("Script entrypoint %s is unavailable", method)
	}
	var failure error
	finished := false
	resolve := rt.Function("resolve", 1, func(_ *moejs.Realm, _ moejs.Value, args []moejs.Value) (moejs.Value, error) {
		if method == "load" {
			output.Collected, failure = captureFeedResult(rt, moejs.Arg(args, 0))
			finished = true
			return moejs.Undefined(), nil
		}
		value, err := rt.AppendJSON(nil, moejs.Arg(args, 0))
		if len(value) > 16*1024*1024 {
			err = errors.New("JavaScript result exceeds 16 MiB")
		}
		output.Value = value
		failure = err
		finished = true
		return moejs.Undefined(), nil
	})
	reject := rt.Function("reject", 1, func(_ *moejs.Realm, _ moejs.Value, args []moejs.Value) (moejs.Value, error) {
		value := moejs.Arg(args, 0)
		b, _ := rt.AppendJSON(nil, value)
		var typed Error
		if json.Unmarshal(b, &typed) == nil && typed.Message != "" {
			failure = &typed
		} else {
			failure = errors.New(value.String())
		}
		finished = true
		return moejs.Undefined(), nil
	})
	helper, err := moejs.CompileFunction("script-call", "fn,arg,ok,bad", `try{Promise.resolve(fn(arg)).then(value=>ok(value===undefined?null:value),e=>bad({code:e?.code??"JAVASCRIPT_FAILED",message:e?.message??String(e),loginUrl:e?.loginUrl,diagnostics:e?.diagnostics}));}catch(e){bad({code:e?.code??"JAVASCRIPT_FAILED",message:e?.message??String(e),loginUrl:e?.loginUrl,diagnostics:e?.diagnostics});}`, moejs.FunctionOptions{})
	if err != nil {
		return Result{}, err
	}
	wrapper, err := rt.RunScript(helper)
	if err != nil {
		return Result{}, err
	}
	err = loop.Run(func(rt *moejs.Runtime) error {
		_, err := rt.CallFunction(wrapper, moejs.Undefined(), fn, arg, resolve, reject)
		return err
	})
	if err := context.Cause(ctx); err != nil {
		return Result{}, err
	}
	if err != nil {
		return Result{}, err
	}
	if failure != nil {
		return Result{}, failure
	}
	if !finished {
		return Result{}, errors.New("Script ended with an unresolved result")
	}
	output.Dependencies = loader.Dependencies()
	return output, nil
}
