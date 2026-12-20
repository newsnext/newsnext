package server

import (
	"context"
	"fmt"
	"path/filepath"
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

type actionRegistry struct {
	catalog *catalog
	scope   actionScope
}

func (s *Server) registeredActions(ctx context.Context) actionRegistry {
	scope, _ := ctx.Value(actionScopeKey{}).(actionScope)
	return actionRegistry{catalog: s.catalog, scope: scope}
}

func builtinAction(name string) *ActionDescriptor {
	for i := range contracts.Actions {
		if contracts.Actions[i].Name == name {
			return &contracts.Actions[i]
		}
	}
	return nil
}

func (r actionRegistry) allows(action ActionDescriptor) bool {
	if r.scope == trustedActions {
		return true
	}
	if action.Origin == "plugin" {
		return r.scope == widgetLoaderActions
	}
	return action.Origin == "builtin" && action.Kind == "query" &&
		!desktopDiagnosticAction(action.Name) && action.Name != "daemon.getLogs" &&
		!strings.HasPrefix(action.Name, "developer.")
}

// Discovery, named execution and directory runs all use the same validation.
func readScriptAction(directory string, plugin Plugin) (ActionDescriptor, error) {
	path, err := safeFile(directory, "action.json")
	if err != nil {
		return ActionDescriptor{}, err
	}
	manifest, err := readJSON(path)
	if err != nil {
		return ActionDescriptor{}, err
	}
	if err := validate("action", manifest); err != nil {
		return ActionDescriptor{}, err
	}
	action := ActionDescriptor{
		Origin: "local", Kind: "command", Name: filepath.Base(directory), directory: directory,
		importRoot:  directory,
		execRules:   array(manifest["exec"]),
		Description: text(manifest["description"]), Input: object(manifest["inputSchema"]), Output: object(manifest["outputSchema"]),
	}
	if plugin.ID != "" {
		action.Name, action.Origin = plugin.ID+"."+action.Name, "plugin"
		action.PluginID, action.PluginName = plugin.ID, plugin.Name
		action.importRoot = plugin.Directory
	}
	if manifest["network"] != nil {
		action.network, _, err = decodeSourceNetwork(manifest)
		if err != nil {
			return ActionDescriptor{}, err
		}
	}
	return action, nil
}

// Load manifests on demand so an edit takes effect without reloading the catalog.
// Only names enumerated from installed directories can select a script.
func (r actionRegistry) installed(name, prefix, origin string) []ActionDescriptor {
	var actions []ActionDescriptor
	if r.catalog == nil || r.scope == widgetViewActions || origin == "builtin" {
		return actions
	}
	scan := func(root string, plugin Plugin) {
		for _, id := range directories(root) {
			fullName := id
			if plugin.ID != "" {
				fullName = plugin.ID + "." + id
			}
			if name != "" && fullName != name || !strings.HasPrefix(fullName, prefix) || builtinAction(fullName) != nil {
				continue
			}
			dir := filepath.Join(root, id)
			action, err := readScriptAction(dir, plugin)
			if err != nil {
				r.catalog.logs.write("warn", "newsnext::actions", fmt.Sprintf("Skipping Action %s: %v", fullName, err))
				continue
			}
			actions = append(actions, action)
		}
	}
	if origin != "plugin" && !strings.Contains(name, ".") && !strings.Contains(prefix, ".") && r.scope == trustedActions {
		scan(r.catalog.config.Actions, Plugin{})
	}
	if origin != "local" && (name == "" || strings.Contains(name, ".")) {
		for _, plugin := range r.catalog.Plugins() {
			if name != "" && !strings.HasPrefix(name, plugin.ID+".") {
				continue
			}
			scan(filepath.Join(plugin.Directory, "actions"), plugin)
		}
	}
	return actions
}

func (r actionRegistry) resolve(name string) (ActionDescriptor, error) {
	var action ActionDescriptor
	if builtin := builtinAction(name); builtin != nil {
		action = *builtin
	} else if r.scope == widgetViewActions || r.scope == widgetLoaderActions && !strings.Contains(name, ".") {
		return action, fail("FORBIDDEN", "Action unavailable to Widgets")
	} else if installed := r.installed(name, "", ""); len(installed) > 0 {
		action = installed[0]
	} else {
		return action, fail("ACTION_NOT_AVAILABLE", "Unknown Action '"+name+"'")
	}
	if !r.allows(action) {
		return ActionDescriptor{}, fail("FORBIDDEN", "Action unavailable to Widgets")
	}
	return action, nil
}

func (r actionRegistry) list(input Object) []ActionDescriptor {
	name, prefix, origin := text(input["name"]), text(input["prefix"]), text(input["origin"])
	actions := []ActionDescriptor{}
	if origin == "" || origin == "builtin" {
		for _, action := range contracts.Actions {
			if (name == "" || name == action.Name) && strings.HasPrefix(action.Name, prefix) && r.allows(action) {
				actions = append(actions, action)
			}
		}
	}
	return append(actions, r.installed(name, prefix, origin)...)
}
