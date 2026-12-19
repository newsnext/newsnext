package server

import (
	"context"
	"path/filepath"
	"strings"

	"newsnext/server/internal/script"
)

func widgetLoaderConfig(manifest Object) Object {
	feed := Object{"network": []any{}}
	for _, key := range []string{"secrets", "network", "exec"} {
		if value := manifest[key]; value != nil {
			feed[key] = value
		}
	}
	feed["params"] = ordinaryWidgetParams(manifest)
	// The compiled loader retains its parameter definitions and permissions.
	feed["loader"] = manifest["loader"]
	feed = clone(feed)
	delete(object(feed["loader"]), "queries")
	return feed
}

func widgetFields(manifest Object) bool {
	kind := object(manifest["loader"])["type"]
	return (kind == "json" || kind == "html") && manifest["feedExtraction"] != true
}

func widgetDataIdentity(manifest Object) []any {
	return []any{widgetFields(manifest), manifest["loader"], manifest["params"], manifest["baseUrl"], manifest["network"], manifest["exec"], manifest["secrets"]}
}

func widgetModule(loader Object) string {
	for _, key := range []string{"load", "request"} {
		if ref := text(loader[key]); ref != "" {
			module, _, _ := strings.Cut(ref, "#")
			return strings.TrimPrefix(module, "./")
		}
	}
	return ""
}

func (i *widgets) widgetSource(ctx context.Context, directory string, manifest Object) (*Source, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	name := filepath.Base(directory)
	// Module paths and symlinks must be resolved on every execution.
	var revision string
	if widgetModule(object(manifest["loader"])) == "" {
		revision = fingerprint("widget-data", widgetDataIdentity(manifest))
		i.mu.RLock()
		source := i.loaders[name]
		i.mu.RUnlock()
		if source != nil && source.Directory == directory && source.Revision == revision {
			return source, nil
		}
	}
	id := "widget-" + name
	feed := widgetLoaderConfig(manifest)
	base, err := sourceBaseURL(manifest)
	if err != nil {
		return nil, err
	}
	if err := validateSourceTree(feed, 0); err != nil {
		return nil, err
	}
	if err := validateFeedConfig(ctx, feed); err != nil {
		return nil, err
	}
	plan, err := compileSourceLoader(feed, base, widgetFields(manifest))
	if err != nil {
		return nil, err
	}
	source := &Source{ID: id, Revision: revision, Directory: directory, SecretID: "widget:" + name, Feeds: map[string]*sourceLoader{id + ":data": plan}}
	if plan.module != "" {
		source.Modules = sourceModulePaths{}
		if err := source.Modules.add(directory, object(feed["loader"])); err != nil {
			return nil, err
		}
	}
	delete(feed, "loader")
	if revision != "" {
		i.mu.Lock()
		if i.locations[name] == directory {
			i.loaders[name] = source
		}
		i.mu.Unlock()
	} else if filepath.Dir(directory) != i.app.Config.Widgets {
		// A plugin owns its shared library as well as its Widget entrypoints.
		source.Directory = filepath.Dir(filepath.Dir(directory))
	}
	return source, nil
}

func (i *widgets) loadWidget(ctx context.Context, directory string, manifest, params, scope Object) (script.Result, error) {
	source, err := i.widgetSource(ctx, directory, manifest)
	if err != nil {
		return script.Result{}, err
	}
	var lease *BrowserLease
	if i.app.browsers != nil {
		lease = i.app.browsers.Capture()
	}
	return runSourceLoader(i.app, ctx, source.execution("data"), params, lease, nil, scope, func(output script.Result) (script.Result, error) { return output, nil })
}

// Compile request templates and validate network policy without importing user code.
func (i *widgets) validateLoader(directory string, manifest Object) error {
	_, err := i.widgetSource(i.app.ctx, directory, manifest)
	return err
}
