package server

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/MoeForge/moego/json"
	"github.com/santhosh-tekuri/jsonschema/v6"
	"newsnext/server/internal/script"
)

// Discovery retains contracts and policies only. Each calling script
// loads a Plugin on first use and owns its registered JavaScript functions.
type pluginRegistry struct {
	refreshMu sync.Mutex
	current   atomic.Pointer[pluginCatalog]
}
type pluginCatalog struct {
	byID     map[string]*plugin // A nil entry marks a Plugin that failed discovery.
	byName   map[string]*pluginAction
	ordered  []*pluginAction
	bindings map[string]script.PluginAction
}
type plugin struct {
	entry        string
	dependencies map[string]string
	network      []feedNetworkRule
	actions      []*pluginAction
}
type pluginAction struct {
	owner         *plugin
	descriptor    ActionDescriptor
	input, output *jsonschema.Schema
}

func (r *pluginRegistry) actions() []*pluginAction {
	if catalog := r.current.Load(); catalog != nil {
		return catalog.ordered
	}
	return nil
}
func (catalog *pluginCatalog) find(name string) *pluginAction {
	if catalog != nil {
		return catalog.byName[name]
	}
	return nil
}

func (r *pluginRegistry) bindings() map[string]script.PluginAction {
	if catalog := r.current.Load(); catalog != nil {
		return catalog.bindings
	}
	return nil
}

func (s *Server) refreshPlugins(ctx context.Context) error {
	r := &s.plugins
	r.refreshMu.Lock()
	defer r.refreshMu.Unlock()
	old := r.current.Load()
	next := &pluginCatalog{byID: map[string]*plugin{}, byName: map[string]*pluginAction{}, bindings: map[string]script.PluginAction{}}
	for _, id := range directories(s.Config.Plugins) {
		if err := ctx.Err(); err != nil {
			return err
		}
		var previous *plugin
		if old != nil {
			previous = old.byID[id]
		}
		installed, err := s.discoverPlugin(ctx, id, previous)
		if err != nil {
			next.byID[id] = nil
			s.logs.write("warn", "newsnext::plugins", fmt.Sprintf("Skipping Plugin %s: %v", id, err))
			continue
		}
		next.byID[id] = installed
		for _, action := range installed.actions {
			next.byName[action.descriptor.Name] = action
			next.ordered = append(next.ordered, action)
			next.bindings[action.descriptor.Name] = script.PluginAction{
				Entry: installed.entry,
				Begin: func(ctx context.Context, input Object) (script.PluginCall, error) {
					return s.beginPluginAction(ctx, action, input)
				},
			}
		}
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	r.current.Store(next)
	return nil
}

func (s *Server) discoverPlugin(ctx context.Context, id string, previous *plugin) (*plugin, error) {
	if slices.Contains([]string{"list", "has", "execute", "then", "constructor", "prototype", "__proto__"}, id) {
		return nil, fmt.Errorf("reserved Action namespace %q", id)
	}
	if builtinActionDomain(id) {
		return nil, fmt.Errorf("built-in Action namespace %q", id)
	}
	directory := filepath.Join(s.Config.Plugins, id)
	entry := ""
	for _, file := range []string{"index.js", "index.ts"} {
		if _, err := os.Lstat(filepath.Join(directory, file)); os.IsNotExist(err) {
			continue
		}
		path, err := safeFile(directory, file)
		if err != nil {
			return nil, err
		}
		if entry != "" {
			return nil, fmt.Errorf("multiple Plugin entry points")
		}
		entry = path
	}
	if entry == "" {
		return nil, fmt.Errorf("expected index.js or index.ts")
	}
	if previous != nil && previous.entry == entry && unchanged(previous.dependencies) {
		return previous, nil
	}
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	result, err := s.engine.Run(ctx, "plugin", Object{"module": entry}, directory, script.Host{})
	if err != nil {
		return nil, err
	}
	if !unchanged(result.Dependencies) {
		return nil, fmt.Errorf("Plugin changed during registration")
	}
	var registration struct {
		Network []any              `json:"network"`
		Actions []ActionDescriptor `json:"actions"`
	}
	if err := json.Unmarshal(result.Value, &registration); err != nil {
		return nil, err
	}
	if len(registration.Actions) == 0 || len(registration.Actions) > 64 {
		return nil, fmt.Errorf("expected 1 to 64 Actions")
	}
	if err := validate("plugin.network", registration.Network); err != nil {
		return nil, err
	}
	network, _, err := decodeSourceNetwork(Object{"network": registration.Network})
	if err != nil {
		return nil, err
	}
	installed := &plugin{entry: entry, dependencies: result.Dependencies, network: network}
	seen := map[string]bool{}
	for _, descriptor := range registration.Actions {
		if !identifier.MatchString(descriptor.Name) || seen[descriptor.Name] || descriptor.Input == nil || descriptor.Output == nil {
			return nil, fmt.Errorf("invalid or duplicate Action %q", descriptor.Name)
		}
		seen[descriptor.Name] = true
		descriptor.PluginID = id
		descriptor.Name = id + "." + descriptor.Name
		descriptor.Kind = "command"
		input, err := compileContract(descriptor.Name+".input", descriptor.Input)
		if err != nil {
			return nil, fmt.Errorf("%s input: %w", descriptor.Name, err)
		}
		output, err := compileContract(descriptor.Name+".output", descriptor.Output)
		if err != nil {
			return nil, fmt.Errorf("%s output: %w", descriptor.Name, err)
		}
		installed.actions = append(installed.actions, &pluginAction{owner: installed, descriptor: descriptor, input: input, output: output})
	}
	return installed, nil
}

func (s *Server) beginPluginAction(ctx context.Context, action *pluginAction, input Object) (script.PluginCall, error) {
	if err := action.input.Validate(input); err != nil {
		return script.PluginCall{}, scriptHostError(invalid(err.Error()))
	}
	owner := action.owner
	if s.plugins.current.Load().find(action.descriptor.Name) != action || !unchanged(owner.dependencies) {
		return script.PluginCall{}, scriptHostError(fail("ABORTED", "Plugin changed before invocation"))
	}
	var lease *BrowserLease
	if slices.ContainsFunc(owner.network, feedNetworkRule.usesBrowser) {
		if scope, ok := ctx.Value(widgetFeedsKey{}).(*widgetFeeds); ok {
			lease = scope.lease
		} else {
			lease = s.browsers.Capture("")
		}
	}
	fullName := action.descriptor.Name
	return script.PluginCall{
		Fetch: scriptFetch(s.networkFetch(fullName, owner.network, lease, nil, false, nil)),
		Finish: func(value any, dependencies map[string]string) (any, bool, error) {
			if lease != nil && lease.Used.Load() {
				if err := s.browsers.Assert(lease); err != nil {
					return nil, false, scriptHostError(err)
				}
			}
			if s.plugins.current.Load().find(fullName) != action || !unchanged(owner.dependencies) || !dependenciesMatch(dependencies, owner.dependencies) {
				return nil, false, scriptHostError(fail("ABORTED", "Plugin changed during execution"))
			}
			if err := action.output.Validate(value); err != nil {
				return nil, false, scriptHostError(fail("INVALID_ACTION_RESULT", err.Error()))
			}
			recordWidgetDependencies(ctx, dependencies)
			return s.projectNewsValue(ctx, value)
		},
	}, nil
}

// Direct requests (e.g. IPC) lack a caller VM. The request itself owns one.
func (s *Server) runPluginAction(ctx context.Context, action *pluginAction, input Object, timeout int64) (any, error) {
	if timeout == 0 {
		timeout = 60000
	}
	ctx, cancel := context.WithTimeout(ctx, time.Duration(timeout)*time.Millisecond)
	defer cancel()
	// Native callers may pass typed Go slices or maps. Script calls already
	// supply a normalized JSON object.
	input, ok := jsonValueForSchema(input).(Object)
	if !ok {
		return nil, invalid("Expected a Plugin Action input object")
	}
	call, err := s.beginPluginAction(ctx, action, input)
	if err != nil {
		return nil, scriptError(err)
	}
	entry := action.owner.entry
	_, name, _ := strings.Cut(action.descriptor.Name, ".")
	output, err := s.engine.Run(ctx, "plugin", Object{"module": entry, "name": name, "input": input}, filepath.Dir(entry), script.Host{Fetch: call.Fetch})
	if err != nil {
		return nil, scriptError(err)
	}
	var value any
	if err := json.Unmarshal(output.Value, &value); err != nil {
		return nil, err
	}
	value, _, err = call.Finish(value, output.Dependencies)
	return value, scriptError(err)
}
