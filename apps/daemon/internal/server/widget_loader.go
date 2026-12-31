package server

import (
	"context"
	"path/filepath"
	"strings"
	"time"

	"newsnext/server/internal/script"
)

type widgetDebug struct {
	started time.Time
	preview bool
	traces  fetchDiagnostics
}

// Draft directory names may contain spaces or other characters invalid in Feed IDs.
func widgetDirectoryID(directory string) string {
	if name := filepath.Base(directory); validPackageID(name) {
		return name
	}
	return "preview"
}

func widgetPreviewDirectory(path string) (string, error) {
	path = filepath.Clean(path)
	if filepath.Base(path) == "widget.json" {
		path = filepath.Dir(path)
	}
	directory, err := filepath.EvalSymlinks(path)
	if err != nil {
		return "", err
	}
	if script.InNodeModules(path) || script.InNodeModules(directory) {
		return "", invalid("Widgets in node_modules are unavailable")
	}
	return directory, nil
}

func widgetLoaderConfig(manifest Object, ref string) Object {
	feed := Object{"network": []any{}}
	for _, key := range []string{"secrets", "network", "exec"} {
		if value := manifest[key]; value != nil {
			feed[key] = value
		}
	}
	feed["params"] = ordinaryWidgetParams(manifest)
	feed["loader"] = Object{"type": "custom", "load": ref}
	return feed
}

func widgetDataIdentity(manifest Object) []any {
	return []any{manifest["loader"], manifest["params"], manifest["baseUrl"], manifest["network"], manifest["exec"], manifest["secrets"]}
}

func widgetModule(ref any) string {
	module, _, _ := strings.Cut(text(ref), "#")
	return strings.TrimPrefix(module, "./")
}

func widgetSource(ctx context.Context, directory string, manifest Object, ref string) (*Source, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	name := widgetDirectoryID(directory)
	id := "widget-" + name
	feed := widgetLoaderConfig(manifest, ref)
	base, err := sourceBaseURL(manifest)
	if err != nil {
		return nil, err
	}
	if err := validateSourceTree(feed, 0); err != nil {
		return nil, err
	}
	plan, err := compileSourceLoader(feed, base)
	if err != nil {
		return nil, err
	}
	source := &Source{ID: id, Directory: directory, SecretID: "widget:" + name, Feeds: map[string]*sourceLoader{id + ":data": plan}}
	source.Modules = sourceModulePaths{}
	if err := source.Modules.add(directory, object(feed["loader"])); err != nil {
		return nil, err
	}
	delete(feed, "loader")
	return source, nil
}

func (i *widgets) loadWidget(ctx context.Context, directory string, manifest, params, scopeInput Object, lease *BrowserLease, debug *widgetDebug) (script.Result, error) {
	source, err := widgetSource(ctx, directory, manifest, text(object(manifest["loader"])["load"]))
	if err != nil {
		return script.Result{}, err
	}
	execution := source.execution("data")
	var traces *fetchDiagnostics
	if debug != nil {
		traces = &debug.traces
		if debug.preview {
			source.SecretID = "preview:" + fingerprint("widget-path", directory)
			if err := checkPreviewGrants(ctx, execution); err != nil {
				return script.Result{}, err
			}
		}
	} else if lease != nil {
		defer func() {
			if lease.Used.Load() {
				i.noteBrowserUse(text(scopeInput["widgetId"]))
			}
		}()
	}
	scope := &widgetFeeds{directory: directory, lease: lease, debug: debug, dependencies: map[string]string{}}
	ctx = context.WithValue(ctx, widgetFeedsKey{}, scope)
	return runSourceLoader(i.app, ctx, execution, params, lease, traces, scopeInput, func(output script.Result) (script.Result, error) {
		scope.mu.Lock()
		defer scope.mu.Unlock()
		mergeDependencies(output.Dependencies, scope.dependencies)
		return output, nil
	})
}

// Validate the backend and instance Actions without importing user code.
func (i *widgets) validateLoader(directory string, manifest Object) error {
	if ref := text(object(manifest["loader"])["load"]); ref != "" {
		if _, err := widgetSource(i.app.ctx, directory, manifest, ref); err != nil {
			return err
		}
	}
	for _, ref := range object(manifest["actions"]) {
		if _, err := widgetSource(i.app.ctx, directory, manifest, text(ref)); err != nil {
			return err
		}
	}
	return nil
}
