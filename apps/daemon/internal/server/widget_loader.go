package server

import (
	"context"
	"path/filepath"
	"strings"
	"time"

	"newsnext/server/internal/script"
)

func widgetLoaderConfig(manifest Object) Object {
	feed := Object{"id": "data", "network": []any{}}
	for _, key := range []string{"secrets", "network", "exec"} {
		if value := manifest[key]; value != nil {
			feed[key] = value
		}
	}
	feed["params"] = ordinaryWidgetParams(manifest)
	loader := clone(object(manifest["loader"]))
	delete(loader, "queries")
	feed["loader"] = loader
	return feed
}

func widgetOutput(manifest Object) string {
	loader := object(manifest["loader"])
	switch loader["type"] {
	case "custom":
		return "custom"
	case "json", "html":
		if manifest["feedExtraction"] != true {
			return "fields"
		}
	}
	return ""
}

func widgetDataIdentity(manifest Object) []any {
	return []any{widgetOutput(manifest), manifest["loader"], manifest["params"], manifest["baseUrl"], manifest["network"], manifest["exec"], manifest["secrets"]}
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

func widgetSource(directory string, manifest Object) (*Source, error) {
	id := "widget-" + filepath.Base(directory)
	feed := widgetLoaderConfig(manifest)
	definition := Object{"title": manifest["title"], "color": manifest["color"], "feeds": []any{feed}}
	if base := manifest["baseUrl"]; base != nil {
		definition["baseUrl"] = base
	}
	source := &Source{ID: id, Directory: directory, Definition: raw(definition), SecretID: "widget:" + filepath.Base(directory)}
	modules, err := sourceModules(source.Definition, directory)
	if err != nil {
		return nil, err
	}
	source.Modules = modules
	feed["id"] = id + ":data"
	if err := source.setCatalogFeeds([]Object{feed}); err != nil {
		return nil, err
	}
	return source, nil
}

func (i *widgets) loadWidget(ctx context.Context, directory string, manifest, params, scope Object) (script.Result, error) {
	source, err := widgetSource(directory, manifest)
	if err != nil {
		return script.Result{}, err
	}
	// A plugin owns its shared library as well as its Widget entrypoints.
	if filepath.Dir(directory) != i.app.Config.Widgets {
		source.Directory = filepath.Dir(filepath.Dir(directory))
	}
	var lease *BrowserLease
	if i.app.browsers != nil {
		lease = i.app.browsers.Capture()
	}
	return runSourceLoader(i.app, ctx, source, "data", params, lease, nil, Object{"context": scope, "widgetOutput": widgetOutput(manifest)}, func(output script.Result) (script.Result, error) { return output, nil })
}

// Compile request templates and validate network policy without importing user code.
func (i *widgets) validateLoader(directory string, manifest Object) error {
	source, err := widgetSource(directory, manifest)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(i.app.ctx, 10*time.Second)
	defer cancel()
	_, err = i.app.engine.Run(ctx, "catalog", Object{"sourceId": source.ID, "source": source.Definition, "widgetOutput": widgetOutput(manifest)}, directory, script.Host{}, nil)
	if err != nil {
		return scriptError(err)
	}
	return nil
}
