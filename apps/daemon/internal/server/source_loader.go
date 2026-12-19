package server

import (
	"cmp"
	"context"
	"fmt"
	"net/http"
	"slices"
	"strings"

	"newsnext/server/internal/htmlprocessing"
	"newsnext/server/internal/script"
)

// A loader is immutable for the lifetime of its Source revision. Per-load
// credentials, network leases and command budgets never enter the catalog.
type sourceLoader struct {
	descriptor                     Object
	network, imageProxy            []feedNetworkRule
	requiresBrowser, mayUseBrowser bool
	widgetFields                   bool
	baseURL                        string
	module, exportName             string
	open                           loaderInput
	parse                          loaderFormat
}

func compileSourceLoader(feed Object, baseURL string, widgetFields bool) (*sourceLoader, error) {
	loader := object(feed["loader"])
	params := object(feed["params"])
	network, images, err := decodeSourceNetwork(feed)
	if err != nil {
		return nil, err
	}
	plan := &sourceLoader{
		descriptor: feed, network: network, imageProxy: images,
		baseURL: baseURL, widgetFields: widgetFields,
		mayUseBrowser:   slices.ContainsFunc(network, feedNetworkRule.usesBrowser),
		requiresBrowser: len(array(feed["secrets"])) > 0 || len(network) > 0 && !slices.ContainsFunc(network, func(rule feedNetworkRule) bool { return !rule.usesBrowser() }),
	}
	if loader["type"] != "custom" {
		plan.parse, err = compileLoaderFormat(loader, baseURL, params, widgetFields)
		if err != nil {
			return nil, err
		}
	}
	if ref := cmp.Or(text(loader["load"]), text(loader["request"])); ref != "" {
		plan.module, plan.exportName, _ = strings.Cut(ref, "#")
		return plan, nil
	}
	if argv := array(loader["exec"]); len(argv) > 0 && !matchesExecRule(array(feed["exec"]), text(argv[0]), argv[1:], true) {
		return nil, fmt.Errorf("loader.exec requires a matching exec rule")
	}
	plan.open, err = compileLoaderInput(loader, baseURL, params)
	if err != nil {
		return nil, err
	}
	return plan, nil
}

func (plan *sourceLoader) run(ctx context.Context, engine *script.Engine, source *Source, params Object, secrets map[string]string, host script.Host, commands *loaderCommands, widget Object) (script.Result, error) {
	var out script.Result
	var err error
	var requestURL string
	if plan.open != nil {
		out.Body, requestURL, err = plan.open(ctx, params, host.Fetch, commands)
	} else {
		path := source.Modules[plan.module]
		if path == "" {
			return out, invalid("Unresolved Source module " + plan.module)
		}
		input := Object{"module": path, "exportName": plan.exportName, "params": params, "secrets": secrets}
		if plan.baseURL != "" {
			input["baseUrl"] = plan.baseURL
		}
		method := "load"
		if widget != nil {
			method = "loadWidget"
			input["context"] = widget
		}
		if plan.parse != nil {
			method = "request"
		}
		if fetch := host.Fetch; fetch != nil {
			host.Fetch = func(r *http.Request) (*http.Response, error) {
				response, err := fetch(r)
				return response, scriptHostError(err)
			}
		}
		out, err = engine.Run(ctx, method, input, source.Directory, host, nil)
	}
	if err != nil {
		return script.Result{}, err
	}
	if plan.parse == nil {
		if widget == nil {
			err = prepareLoaderHTML(ctx, out.Data, "")
		}
		return out, err
	}
	out.Data, err = plan.parse(ctx, out.Body, requestURL, params)
	out.Body = nil
	if err != nil {
		return script.Result{}, err
	}
	if !plan.widgetFields {
		if err := prepareLoaderHTML(ctx, out.Data, plan.baseURL); err != nil {
			return script.Result{}, err
		}
	}
	if widget != nil {
		out.Value, err = marshal(out.Data)
		if err == nil && len(out.Value) > 16<<20 {
			err = fmt.Errorf("Widget result exceeds 16 MiB")
		}
	}
	return out, err
}

func prepareLoaderHTML(ctx context.Context, result any, baseURL string) error {
	var base *string
	if baseURL != "" {
		base = &baseURL
	}
	for _, entry := range array(object(result)["items"]) {
		item := object(entry)
		content, ok := item["content"].(Object)
		if !ok {
			continue
		}
		html, present := content["html"]
		if !present {
			continue
		}
		delete(content, "html")
		if html == nil || html == "" {
			continue
		}
		if content["text"] != nil && content["text"] != "" || content["markdown"] != nil && content["markdown"] != "" {
			return invalidFeedOutput("content must contain only one of markdown, text, or html")
		}
		body, ok := html.(string)
		if !ok {
			return invalidFeedOutput("content.html must be a string")
		}
		markdown, err := htmlprocessing.Markdown(ctx, body, base)
		if err != nil {
			return err
		}
		title := item["title"]
		if parts := array(title); len(parts) == 1 {
			title = parts[0]
		}
		if markdown != title {
			content["markdown"] = markdown
		}
	}
	return ctx.Err()
}
