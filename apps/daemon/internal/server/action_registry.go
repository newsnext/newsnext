package server

import (
	"context"
	"fmt"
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

func builtinAction(name string) *ActionDescriptor {
	for i := range contracts.Actions {
		if contracts.Actions[i].Name == name {
			return &contracts.Actions[i]
		}
	}
	return nil
}

func (r actionScope) allows(action ActionDescriptor) bool {
	if r == trustedActions {
		return true
	}
	if action.PluginID != "" || action.Name == "feed.load" {
		return r == widgetLoaderActions
	}
	return action.Kind == "query" &&
		!desktopDiagnosticAction(action.Name) && action.Name != "daemon.getLogs" &&
		!strings.HasPrefix(action.Name, "developer.")
}

func builtinActionDomain(id string) bool {
	for _, builtin := range contracts.Actions {
		if strings.HasPrefix(builtin.Name, id+".") {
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

func (r actionScope) resolve(name string, plugins *pluginCatalog) (ActionDescriptor, error) {
	action := builtinAction(name)
	if action == nil {
		id, method, qualified := strings.Cut(name, ".")
		if qualified && !builtinActionDomain(id) {
			if r == widgetViewActions {
				return ActionDescriptor{}, fail("FORBIDDEN", "Action unavailable to Widgets")
			}
			return ActionDescriptor{}, plugins.unavailable(id, method)
		}
		return ActionDescriptor{}, fail("ACTION_NOT_AVAILABLE", "Unknown Action '"+name+"'")
	}
	if !r.allows(*action) {
		return ActionDescriptor{}, fail("FORBIDDEN", "Action unavailable to Widgets")
	}
	return *action, nil
}

func (s *Server) listActions(ctx context.Context, input Object) []ActionDescriptor {
	r := callerActionScope(ctx)
	name, prefix := text(input["name"]), text(input["prefix"])
	actions := []ActionDescriptor{}
	add := func(action ActionDescriptor) {
		if (name == "" || name == action.Name) && strings.HasPrefix(action.Name, prefix) && r.allows(action) {
			actions = append(actions, action)
		}
	}
	for _, action := range contracts.Actions {
		add(action)
	}
	for _, action := range s.plugins.actions() {
		add(action.descriptor)
	}
	return actions
}
