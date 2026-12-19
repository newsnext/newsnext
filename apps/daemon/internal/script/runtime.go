package script

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"path/filepath"

	"github.com/MoeForge/moego/json"
	"github.com/MoeForge/moejs"
	"github.com/MoeForge/moejs/eventloop"
	"github.com/MoeForge/moejs/node"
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
	Data           Object
	Body           []byte
	Stdout, Stderr string
	Dependencies   map[string]string
}
type Engine struct {
	loader     *Loader
	executions *executionQueue
	ctx        context.Context
	cancel     context.CancelCauseFunc
}

func New(directory string) *Engine {
	ctx, cancel := context.WithCancelCause(context.Background())
	return &Engine{loader: NewLoader(directory), executions: newExecutionQueue(), ctx: ctx, cancel: cancel}
}
func (e *Engine) Close() {
	e.cancel(errors.New("Script engine is closed"))
}

type depthKey struct{}

func (e *Engine) Run(ctx context.Context, method string, input any, directory string, host Host, client *http.Client) (Result, error) {
	ctx, cancel := context.WithCancelCause(ctx)
	defer cancel(nil)
	stopEngine := context.AfterFunc(e.ctx, func() { cancel(context.Cause(e.ctx)) })
	defer stopEngine()
	if err := context.Cause(e.ctx); err != nil {
		return Result{}, err
	}
	nested, _ := ctx.Value(depthKey{}).(bool)
	ctx = context.WithValue(ctx, depthKey{}, true)
	release, err := e.executions.acquire(ctx, nested)
	if err != nil {
		return Result{}, err
	}
	defer release()

	if err := context.Cause(ctx); err != nil {
		return Result{}, err
	}
	loader := e.loader.Session(ctx)
	if directory == "" {
		directory = e.loader.Directory
	}
	sourceLoad := method == "load" || method == "loadWidget" || method == "request"
	if sourceLoad {
		if err := loader.restrictImports(directory); err != nil {
			return Result{}, err
		}
	}
	imp := node.Importer(&moejs.Importer{Resolve: loader.Resolve, Meta: loader.Meta})
	rt := moejs.NewRuntime(moejs.Options{Importer: imp, MemoryLimit: 256 << 20})
	loop, err := eventloop.New(rt, eventloop.Options{})
	if err != nil {
		return Result{}, err
	}
	defer loop.Terminate()

	environment, err := installStandardRuntime(ctx, loop, directory, scriptHTTPClient(client, host, sourceLoad), sourceLoad)
	if err != nil {
		return Result{}, err
	}
	defer environment.Close()
	if err := installProcessingHost(ctx, rt, host); err != nil {
		return Result{}, err
	}
	if err := installApplicationTransport(ctx, loop, host); err != nil {
		return Result{}, err
	}
	output := Result{}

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
		value := moejs.Arg(args, 0)
		switch method {
		case "request":
			failure = rt.ToGoInto(value, &output.Body)
		case "load":
			output.Data, failure = captureFeedResult(rt, value)
		default:
			output.Value, failure = rt.AppendJSON(nil, value)
			if len(output.Value) > 16<<20 {
				failure = errors.New("JavaScript result exceeds 16 MiB")
			}
		}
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
	output.Stdout, output.Stderr = environment.stdout.String(), environment.stderr.String()
	output.Dependencies = loader.Dependencies()
	return output, nil
}
