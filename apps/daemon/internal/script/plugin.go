package script

import (
	"context"
	"crypto/rand"
	"errors"
	"net/http"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/MoeForge/moejs"

	"newsnext/server/internal/requestpolicy"
)

// The host supplies the allowed entry and contract. The JS handler lives only
// in the calling script. No Plugin has a separate event loop or execution slot.
type PluginAction struct {
	Entry string
	Begin func(context.Context, Object) (PluginCall, error)
}

type PluginCall struct {
	Fetch requestpolicy.Fetch
	// Return the original JSON snapshot to JS when the host leaves it unchanged.
	Finish func(value any, dependencies map[string]string) (output any, changed bool, err error)
}

type pluginModule struct {
	entry  string
	loader *Loader
	token  string
}

type activePluginCall struct {
	PluginCall
	module *pluginModule
	timer  *time.Timer
}

// Only HTTP runs outside the caller's event loop.
type pluginScope struct {
	actions map[string]PluginAction
	modules map[string]*pluginModule
	imports map[string]*pluginModule
	owners  map[string]*pluginModule
	active  map[string]activePluginCall
	routes  sync.Map
	caller  requestpolicy.Fetch
}

func newPluginScope(actions map[string]PluginAction, caller requestpolicy.Fetch) *pluginScope {
	return &pluginScope{
		actions: actions, caller: caller, active: map[string]activePluginCall{},
		modules: map[string]*pluginModule{}, imports: map[string]*pluginModule{}, owners: map[string]*pluginModule{},
	}
}

func (s *pluginScope) module(loader *Loader, entry string) (*pluginModule, error) {
	if m := s.modules[entry]; m != nil {
		return m, nil
	}
	// Keep the caller's import roots unchanged. Only the calling SDK
	// receives the opaque module specifier, never a filesystem path.
	local := loader.Session(loader.ctx)
	if err := local.restrictRoots(filepath.Dir(entry)); err != nil {
		return nil, err
	}
	m := &pluginModule{entry: entry, loader: local, token: "newsnext:plugin/" + rand.Text()}
	s.imports[m.token] = m
	s.modules[entry] = m
	return m, nil
}

func (s *pluginScope) resolver(loader *Loader, fallback moejs.Resolver) moejs.Resolver {
	return func(ref moejs.Referrer, spec string) (*moejs.Module, error) {
		if m := s.imports[spec]; m != nil {
			s.owners[m.entry] = m
			return m.loader.Module(m.entry)
		}
		if ref != nil {
			if m := s.owners[ref.Name()]; m != nil {
				if spec == "@newsnext/sdk" {
					return loader.Module(filepath.Join(loader.Directory, "plugin-sdk.js"))
				}
				if hostModule(spec) {
					return fallback(ref, spec)
				}
				dep, err := m.loader.Resolve(ref, spec)
				if err == nil {
					s.owners[dep.Name()] = m
				}
				return dep, err
			}
		}
		return fallback(ref, spec)
	}
}

func (s *pluginScope) RoundTrip(r *http.Request) (*http.Response, error) {
	fetch := s.caller
	if id := r.Header.Get("X-NewsNext-Invocation"); id != "" {
		route, _ := s.routes.Load(id)
		fetch, _ = route.(requestpolicy.Fetch)
	}
	return scriptFetchTransport{fetch: fetch}.RoundTrip(r)
}

func pluginFailure(err error) Object {
	failure := hostFailure(err)
	return Object{"code": failure.Code, "message": failure.Message}
}

// Parse once so contracts see the same snapshot JS receives, without
// passing the caller's mutable objects to the handler or back to the caller.
func pluginSnapshot(rt *moejs.Runtime, encoded string) (moejs.Value, any, error) {
	value, err := rt.ParseJSONString(encoded)
	if err != nil {
		return moejs.Undefined(), nil, err
	}
	decoded, err := rt.ToGo(value)
	return value, decoded, err
}

func (s *pluginScope) install(ctx context.Context, cancel context.CancelCauseFunc, loader *Loader, rt *moejs.Runtime) error {
	names := make([]string, 0, len(s.actions))
	for name := range s.actions {
		names = append(names, name)
	}
	return rt.SetGlobal("__newsnextPlugins", Object{
		"names": names,
		"open": moejs.NativeFunc(func(_ *moejs.Realm, _ moejs.Value, args []moejs.Value) (moejs.Value, error) {
			snapshot, decoded, err := pluginSnapshot(rt, moejs.Arg(args, 0).String())
			if err != nil {
				return moejs.Undefined(), err
			}
			request, _ := decoded.(Object)
			method, _ := request["method"].(string)
			name, plugin := strings.CutPrefix(method, "plugins.")
			input, _ := request["input"].(Object)
			timeout, _ := request["timeoutMs"].(int64)
			action, ok := s.actions[name]
			if !plugin || !ok || input == nil || timeout < 1 || timeout > 600000 {
				return moejs.Undefined(), errors.New("Invalid Plugin Action request")
			}
			call, err := action.Begin(ctx, input)
			if err != nil {
				return rt.FromGo(Object{"error": pluginFailure(err)})
			}
			module, err := s.module(loader, action.Entry)
			if err != nil {
				return moejs.Undefined(), err
			}
			id := rand.Text()
			// JS handles ordinary timeouts per call. A synchronous infinite loop
			// cannot run JS timers, so interrupt its enclosing script as a backstop.
			timer := time.AfterFunc(time.Duration(timeout)*time.Millisecond+100*time.Millisecond, func() { cancel(context.DeadlineExceeded) })
			s.active[id] = activePluginCall{call, module, timer}
			s.routes.Store(id, call.Fetch)
			return rt.FromGo(Object{"id": id, "module": module.token, "request": snapshot})
		}),
		"close": moejs.NativeFunc(func(_ *moejs.Realm, _ moejs.Value, args []moejs.Value) (moejs.Value, error) {
			id := moejs.Arg(args, 0).String()
			call, ok := s.active[id]
			if !ok {
				return moejs.Undefined(), errors.New("No active Plugin Action")
			}
			call.timer.Stop()
			delete(s.active, id)
			s.routes.Delete(id)
			value := moejs.Arg(args, 1)
			if value.IsUndefined() {
				return moejs.Undefined(), nil
			}
			encoded := value.String()
			if len(encoded) > 16<<20 {
				return moejs.Undefined(), errors.New("JavaScript result exceeds 16 MiB")
			}
			snapshot, result, err := pluginSnapshot(rt, encoded)
			if err != nil {
				return moejs.Undefined(), err
			}
			output, changed, err := call.Finish(result, call.module.loader.Dependencies())
			if err != nil {
				return rt.FromGo(Object{"error": pluginFailure(err)})
			}
			if changed {
				return rt.FromGo(Object{"result": output})
			}
			return rt.FromGo(Object{"result": snapshot})
		}),
	})
}

func (s *pluginScope) close() {
	for _, call := range s.active {
		call.timer.Stop()
	}
}
