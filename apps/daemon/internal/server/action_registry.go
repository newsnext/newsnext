package server

import (
	"context"
	"fmt"
	"maps"
	"slices"
	"strings"
)

// The host supplies the caller's scope. It is never a field on an SDK request.
type actionScopeKey struct{}
type actionScope uint8

const (
	trustedActions actionScope = iota
	widgetLoaderActions
	widgetViewActions
)

func callerActionScope(ctx context.Context) actionScope {
	scope, _ := ctx.Value(actionScopeKey{}).(actionScope)
	return scope
}

// The host supplies the scope. Discovery and execution consult the same policy.
func (r actionScope) allowsMethod(name string) bool {
	switch name {
	case "help", "history.query", "history.search":
		return true
	case "history.export", "cache.getMany", "cache.putMany", "feed.load":
		return r != widgetViewActions
	case "widget.load", "widget.readSnapshot":
		return r != widgetLoaderActions
	case "status":
		return r == trustedActions
	}
	if strings.HasPrefix(name, "plugins.") {
		return r != widgetViewActions
	}
	method := builtinMethods[name]
	return method != nil && (r == trustedActions || slices.Contains(contracts.WidgetActions, name))
}

func builtinActionDomain(id string) bool {
	for _, builtin := range contracts.SDK {
		if root, _, _ := strings.Cut(builtin.Name, "."); root == id {
			return true
		}
	}
	return false
}

func (catalog *pluginCatalog) unavailable(id, method string) error {
	if catalog != nil {
		if plugin, exists := catalog.byID[id]; exists {
			if plugin == nil {
				return fail("ACTION_NOT_AVAILABLE", fmt.Sprintf("Plugin %q failed to load. Check the server log.", id))
			}
			return fail("ACTION_NOT_AVAILABLE", fmt.Sprintf("Plugin %q has no Action %q.", id, method))
		}
	}
	return fail("ACTION_NOT_AVAILABLE", fmt.Sprintf("Plugin %q is not installed.", id))
}

func (m methodDescriptor) summary() Object {
	return Object{"name": m.Name, "kind": m.Kind, "description": m.Description}
}

// Only exact lookups need examples, signatures and optional schemas.
func (m methodDescriptor) detail(scope actionScope, withSchema bool) Object {
	call := "client." + m.Name
	if plugin, ok := strings.CutPrefix(m.Name, "plugins."); ok {
		id, verb, _ := strings.Cut(plugin, ".")
		call = fmt.Sprintf("client.plugins[%q][%q]", id, verb)
		fields := slices.Sorted(maps.Keys(object(m.Input["properties"])))
		required := stringArray(m.Input["required"])
		sample := Object{}
		for i, key := range fields {
			if slices.Contains(required, key) {
				sample[key] = "<" + key + ">"
			} else {
				fields[i] += "?"
			}
		}
		m.Args, m.Example, m.Result = "{ "+strings.Join(fields, ", ")+" }", string(raw(sample)), "JSON"
	}
	if scope == widgetViewActions && m.ViewArgs != "" {
		m.Args, m.Example = m.ViewArgs, ""
		if withSchema {
			m.Input = maps.Clone(m.Input)
			properties := maps.Clone(object(m.Input["properties"]))
			delete(properties, "widgetId")
			m.Input["properties"] = properties
			delete(m.Input, "required")
		}
	}
	entry := m.summary()
	entry["signature"] = call + "(" + m.Args + ") → " + m.Result
	entry["example"] = "return await " + call + "(" + m.Example + ")"
	if m.Name == "history.export" {
		entry["example"] = "for await (const row of " + call + "(" + m.Example + ")) console.log(row.observedAt)"
	}
	if withSchema && m.Input != nil {
		entry["inputSchema"], entry["outputSchema"] = m.Input, m.Output
	}
	return entry
}

func (s *Server) methodHelp(scope actionScope, path string, withSchema bool) any {
	path = strings.TrimPrefix(path, "client.")
	plugins := s.plugins.current.Load()
	canUsePlugins := scope.allowsMethod("plugins.") && plugins != nil
	var list []Object
	if path == "plugins" {
		names := []string{}
		if canUsePlugins {
			for id, plugin := range plugins.byID {
				if plugin != nil {
					names = append(names, "plugins."+id)
				}
			}
			slices.Sort(names)
		}
		return names
	}
	if plugin, ok := strings.CutPrefix(path, "plugins."); ok {
		if !canUsePlugins {
			return nil
		}
		if action := plugins.find(plugin); action != nil {
			method := action.descriptor
			method.Name = path
			return method.detail(scope, withSchema)
		}
		if installed := plugins.byID[plugin]; installed != nil {
			for _, action := range installed.actions {
				method := action.descriptor
				method.Name = "plugins." + method.Name
				list = append(list, method.summary())
			}
			return list
		}
		return nil
	}

	modules := map[string]bool{}
	for _, method := range contracts.SDK {
		rpc := method.RPC
		if rpc == "" {
			rpc = method.Name
		}
		if !scope.allowsMethod(rpc) {
			continue
		}
		if method.Name == path {
			return method.detail(scope, withSchema)
		}
		module, _, _ := strings.Cut(method.Name, ".")
		if path == "" {
			modules[module] = true
		} else if path == module {
			list = append(list, method.summary())
		}
	}
	if path == "" {
		if canUsePlugins && len(plugins.byName) > 0 {
			modules["plugins"] = true
		}
		return slices.Sorted(maps.Keys(modules))
	}
	if len(list) > 0 {
		return list
	}
	return nil
}
