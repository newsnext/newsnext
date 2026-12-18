package server

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/MoeForge/moego/json"
	"newsnext/server/internal/script"
)

func TestFeedNetworkRules(t *testing.T) {
	directory := t.TempDir()
	entry := filepath.Join(directory, "loaders.mjs")
	if err := os.WriteFile(entry, []byte(`
import { hash } from "@newsnext/sdk/source"
export async function load({ mode }, ctx) {
  if (mode === "sdk") {
    const denial = await __newsnextTransport.call("catalog.reload", {}, "test", 1000)
    if (denial.error) throw new Error(denial.error.message)
  }
  if (mode === "fs") await import("node:fs").then(fs => fs.readFileSync("/etc/hosts"))
  if (mode === "global") await globalThis.fetch("https://api.example/signed/article")
  const path = { escape: "/signed/%2fother", unknown: "/other" }[mode] ?? "/signed/article"
  const url = "https://api.example" + path
  const sign = hash("stamp=42", "MD5")
  const searchParams = new URLSearchParams([["stamp", "42"], ["sign", sign]])
  const response = await ctx.fetch(url, {
    method: mode === "post" ? "POST" : "GET",
    headers: { Referer: "https://api.example/", Cookie: "injected=true" },
    searchParams,
  })
  return { items: await response.json() }
}
`), 0600); err != nil {
		t.Fatal(err)
	}
	resources, err := filepath.Abs("../../dist")
	if err != nil {
		t.Fatal(err)
	}
	engine := script.New(resources)
	t.Cleanup(engine.Close)
	definition := json.RawMessage(`{
  "title":"Example","color":"blue",
  "feeds":[
    {
      "id":"static",
      "network":[{"host":"search.example","path":"/main/hotword","methods":["GET"]}],
      "loader":{"type":"json","url":"https://search.example/main/hotword","query":{"limit":30},"items":"list","fields":{"title":"name","url":{"template":"{{ request.url }}"}}}
    },
    {
      "id":"signed",
      "params":{"mode":{"type":"text","title":"Mode","default":"ok"}},
      "network":[
        {"host":"api.example","pathPrefix":"/signed"}
      ],
      "loader":{"type":"custom","load":"./loaders.mjs#load"}
    },
    {
      "id":"post",
      "network":[{"host":"api.example","path":"/submit","methods":["POST"]}],
      "loader":{"type":"json","url":"https://api.example/submit","query":{"page":7},"fetchOptions":{"method":"POST","json":{"count":42,"enabled":true}},"fields":{"title":"title","url":"url"}}
    }
  ]
}`)
	ctx := t.Context()
	output, err := engine.Run(ctx, "catalog", Object{"sourceId": "example", "source": definition}, directory, script.Host{}, nil)
	if err != nil {
		t.Fatal(err)
	}
	var feeds []Object
	if err := json.Unmarshal(output.Value, &feeds); err != nil || len(feeds) != 3 {
		t.Fatalf("Invalid catalog: %s, %v", output.Value, err)
	}
	source := &Source{ID: "example", Definition: definition, Directory: directory, Modules: map[string]string{"./loaders.mjs": entry}, Revision: "fixed", Dependencies: map[string]string{entry: fileHash(entry)}}
	if err := source.setCatalogFeeds(feeds); err != nil {
		t.Fatal(err)
	}
	if feedRequiresBrowser(source.Feeds["example:static"], source.requestNetworks["example:static"]) || len(source.requestNetworks["example:signed"]) != 1 {
		t.Fatalf("Unexpected Feed network catalog: %s", output.Value)
	}

	var calls []string
	var redirect bool
	service := &Server{
		Config: Config{Root: directory}, engine: engine,
		catalog: &catalog{sources: map[string]*Source{"example": source}}, workspace: &Workspace{},
		httpClient: &http.Client{Transport: requestRoundTripper(func(request *http.Request) (*http.Response, error) {
			calls = append(calls, request.URL.String())
			if request.URL.Host == "search.example" {
				return testHTTPResponse(request.URL.String(), 200, []byte(`{"list":[{"name":"Hotword"}]}`)), nil
			}
			if request.URL.Path == "/submit" {
				body, err := io.ReadAll(request.Body)
				request.Body.Close()
				if err != nil || request.Method != http.MethodPost || request.Header.Get("Content-Type") != "application/json" || string(body) != `{"count":42,"enabled":true}` {
					return nil, fmt.Errorf("unexpected POST: %s %s %v", request.Method, body, err)
				}
				return testHTTPResponse(request.URL.String(), 200, []byte(`[{"title":"Submitted","url":"https://api.example/item"}]`)), nil
			}
			if request.Method != http.MethodGet || request.Header.Get("Referer") != "https://api.example/" || request.Header.Get("Cookie") != "" {
				return nil, fmt.Errorf("unexpected outbound request: %s %s %v", request.Method, request.URL, request.Header)
			}
			result := testHTTPResponse(request.URL.String(), 200, []byte(`[{"title":"Signed","url":"https://api.example/article"}]`))
			if redirect {
				result.StatusCode = http.StatusFound
				result.Header.Set("Location", "https://other.example/")
			}
			return result, nil
		})},
	}
	for _, test := range []struct{ key, url string }{
		{"static", "https://search.example/main/hotword?limit=30"},
		{"signed", "https://api.example/signed/article?stamp=42&sign=f2c8ae55b0131494c350093ede096e07"},
		{"post", "https://api.example/submit?page=7"},
	} {
		load, err := service.executeSourceFeed(ctx, source, test.key, Object{}, nil, nil)
		if err != nil || len(load.Result.Items) != 1 {
			t.Fatalf("%s: %v, %s", test.key, err, raw(load))
		}
		if got := calls[len(calls)-1]; got != test.url {
			t.Fatalf("%s used %s, want %s", test.key, got, test.url)
		}
		if test.key == "static" && !strings.Contains(string(load.Result.Items[0]), test.url) {
			t.Fatalf("The loader did not get the outbound request URL: %s", load.Result.Items[0])
		}
	}
	count := len(calls)
	for _, mode := range []string{"escape", "unknown", "post", "sdk", "fs", "global"} {
		if _, err := service.executeSourceFeed(ctx, source, "signed", Object{"mode": mode}, nil, nil); err == nil || len(calls) != count {
			t.Fatalf("%s reached the outbound transport or failed to reject: %v, %v", mode, err, calls)
		}
	}
	redirect = true
	if _, err := service.executeSourceFeed(ctx, source, "signed", Object{}, nil, nil); err == nil || len(calls) != count+1 {
		t.Fatalf("Redirect was followed or not rejected: %v, %v", err, calls)
	}
}

func TestBrowserFeedNetworkRules(t *testing.T) {
	app := browserTestApp(t)
	directory := filepath.Join(app.Config.Root, "sources")
	if err := os.MkdirAll(directory, 0700); err != nil {
		t.Fatal(err)
	}
	definition := `{
  "title":"Example","color":"blue",
  "feeds":[{
    "id":"mixed",
    "params":{"route":{"type":"text","title":"Route","default":"public"}},
    "network":[
      {"host":"api.example","path":"/private","methods":["GET"],"transport":"extension.fetch","credentials":"include"},
      {"host":"api.example","pathPrefix":"/tab","transport":"extension.fetch","context":"https://page.example/"},
      {"host":"api.example"}
    ],
    "imageProxy":[
      {"host":"*.images.example","pathPrefix":"/covers/","transport":"extension.fetch","headers":{"User-Agent":"Example"}},
      {"host":"api.example","pathPrefix":"/tab","transport":"extension.fetch","context":"https://page.example/"}
    ],
    "loader":{"type":"json","url":"https://api.example/{{ feed.params.route | url_path }}","fetchOptions":{"headers":{"Origin":"https://api.example","Referer":"https://api.example/","X-Route":"{{ feed.params.route }}"}},"fields":{"title":"title","url":"url"}}
  },{
    "id":"render",
    "network":[{"host":"api.example","path":"/render","transport":"extension.render","waitFor":"article a"}],
    "loader":{"type":"html","url":"https://api.example/render","items":"article","fields":{"title":"h2","url":{"select":"a","attr":"href"}}}
  },{
    "id":"browser-only",
    "network":[{"host":"api.example","transport":"extension.fetch"}],
    "imageProxy":[{"host":"images.example","headers":{"Referer":"https://api.example/"}}],
    "loader":{"type":"json","url":"https://api.example/private","fields":{"title":"title","url":"url"}}
  }]
}`
	const feedID = "example:mixed"
	if err := os.WriteFile(filepath.Join(directory, "example.json"), []byte(definition), 0600); err != nil {
		t.Fatal(err)
	}
	ctx := t.Context()
	if err := app.catalog.Refresh(ctx); err != nil {
		t.Fatal(err)
	}
	source, err := app.catalog.Resolve(ctx, "example")
	if err != nil {
		t.Fatal(err)
	}
	if available, requiresBrowser := app.collectionFeed(Card{FeedID: "example:browser-only"}); !available || !requiresBrowser {
		t.Fatal("A direct image proxy rule changed collection scheduling")
	}
	app.httpClient.Transport = requestRoundTripper(func(request *http.Request) (*http.Response, error) {
		if request.URL.Path != "/public" {
			return nil, fmt.Errorf("unexpected native path %s", request.URL.Path)
		}
		return testHTTPResponse(request.URL.String(), 200, []byte(`[{"title":"Native","url":"https://api.example/item"}]`)), nil
	})
	if _, err := app.developerRun(ctx, Object{"feedId": feedID}); err != nil {
		t.Fatalf("Native request failed while browser was offline: %v", err)
	}
	if _, err := app.developerRun(ctx, Object{"feedId": feedID, "params": Object{"route": "private"}}); err == nil {
		t.Fatal("Browser-specific route fell back to native")
	}

	operations := make(chan Object, 8)
	connectTestBrowser(t, app, "scoped", func(_ context.Context, name string, input Object) (any, error) {
		operations <- Object{"name": name, "input": input}
		switch name {
		case "browser.rules":
			return nil, nil
		case "browser.fetch":
			address := text(input["url"])
			if address == "https://api.example/render" {
				return testHTTPResponse(address, 200, []byte(`<article><h2>Rendered title</h2><a href="https://api.example/item">Link</a></article>`)), nil
			}
			if strings.Contains(address, "/covers/") || strings.HasSuffix(address, ".png") {
				response := testHTTPResponse(address, 200, []byte("image"))
				response.Header.Set("Content-Type", "image/png")
				return response, nil
			}
			return testHTTPResponse(address, 200, []byte(`[{"title":"Browser","url":"https://api.example/item"}]`)), nil
		default:
			return nil, fmt.Errorf("unexpected browser operation %s", name)
		}
	})
	if _, err := app.developerRun(ctx, Object{"feedId": feedID, "params": Object{"route": "private"}}); err != nil {
		t.Fatal(err)
	}
	imageURL := "https://cdn.images.example/covers/photo.png"
	request, err := http.NewRequestWithContext(ctx, "GET", imageURL, nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := app.feedNetworkFetch(feedID, source.requestNetworks[feedID], app.browsers.Capture(), nil, false, nil)(request); err == nil || !strings.Contains(err.Error(), "has no network rule") {
		t.Fatalf("Loader could use an image proxy route: %v", err)
	}
	if _, _, err := app.loadImage(ctx, imageURL, feedID); err != nil {
		t.Fatal(err)
	}
	const unmatchedURL = "https://cdn.images.example/elsewhere.png"
	app.imageTransport = requestRoundTripper(func(request *http.Request) (*http.Response, error) {
		if request.Header.Get("Accept") != "image/*" || request.Header.Get("User-Agent") != "" || request.Header.Get("Cookie") != "" {
			return nil, fmt.Errorf("Unexpected direct image request: %s", request.URL)
		}
		response := testHTTPResponse(request.URL.String(), http.StatusOK, []byte("direct image"))
		response.Header.Set("Content-Type", "image/png")
		return response, nil
	})
	for _, address := range []string{unmatchedURL, "https://api.example/private"} {
		if result, transport, err := app.loadImage(ctx, address, feedID); err != nil || transport != networkDirect || string(result.body) != "direct image" {
			t.Fatalf("Image without a proxy rule should load directly: %s, %s, %v", address, transport, err)
		}
	}
	if len(operations) != 4 {
		t.Fatalf("Expected two browser requests and two rule updates, got %d operations", len(operations))
	}
	for _, want := range []struct {
		url, credentials string
		headers          []string
	}{
		{"https://api.example/private", "include", []string{"Origin", "Referer"}},
		{imageURL, "omit", []string{"User-Agent"}},
	} {
		rule, fetch := <-operations, <-operations
		command := object(fetch["input"])
		if rule["name"] != "browser.rules" ||
			fetch["name"] != "browser.fetch" || command["url"] != want.url || command["credentials"] != want.credentials || command["redirect"] != "error" {
			t.Fatalf("Unexpected browser network operation: %s %s", raw(rule), raw(fetch))
		}
		for _, header := range want.headers {
			if !strings.Contains(string(raw(rule)), `"header":"`+header+`"`) ||
				strings.Contains(strings.ToLower(string(raw(command["headers"]))), `"`+strings.ToLower(header)+`"`) {
				t.Fatalf("%s did not move from the browser fetch headers to DNR: %s %s", header, raw(rule), raw(fetch))
			}
		}
	}
	result, err := app.developerRun(ctx, Object{"feedId": feedID, "params": Object{"route": "tab"}, "debug": true})
	if err != nil {
		t.Fatal(err)
	}
	trace := array(jsonValue(result)["fetches"])
	if len(trace) != 1 || object(trace[0])["transport"] != networkExtensionFetch || object(trace[0])["browserId"] != "scoped" {
		t.Fatalf("Tab diagnostics lost the transport or browser: %s", raw(trace))
	}
	if _, transport, err := app.loadImage(ctx, "https://api.example/tab/photo.png", feedID); err != nil || transport != networkExtensionFetch {
		t.Fatalf("Tab image did not use the matching rule: %s, %v", transport, err)
	}
	for _, wantHeader := range []bool{true, false} {
		if len(operations) == 0 {
			t.Fatal("Missing tab fetch command")
		}
		fetch := <-operations
		command := object(fetch["input"])
		if fetch["name"] != "browser.fetch" || command["context"] != "https://page.example/" || command["redirect"] != "error" ||
			strings.Contains(strings.ToLower(string(raw(command["headers"]))), "x-route") != wantHeader {
			t.Fatalf("Unexpected tab fetch command: %s", raw(fetch))
		}
	}
	if len(operations) != 0 {
		t.Fatal("Tab fetch installed background rules")
	}
	rendered, err := app.developerRun(ctx, Object{"feedId": "example:render", "debug": true})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(raw(rendered)), "Rendered title") || len(operations) != 1 {
		t.Fatalf("Unexpected render: %s, operations %d", raw(rendered), len(operations))
	}
	op := <-operations
	input := object(op["input"])
	if op["name"] != "browser.fetch" || object(input["render"])["waitFor"] != "article a" || input["credentials"] != nil || input["context"] != nil {
		t.Fatalf("Unexpected render operation: %s", raw(op))
	}
	trace = array(jsonValue(rendered)["fetches"])
	if len(trace) != 1 || object(trace[0])["transport"] != networkExtensionRender || object(trace[0])["browserId"] != "scoped" {
		t.Fatalf("Unexpected render trace: %s", raw(trace))
	}
}

func TestRenderRequiresExactGET(t *testing.T) {
	request, err := http.NewRequest(http.MethodGet, "https://api.example/render", nil)
	if err != nil {
		t.Fatal(err)
	}
	rule := feedNetworkRule{Transport: networkExtensionRender, Host: "api.example"}
	for _, bad := range []feedNetworkRule{
		{Transport: networkExtensionRender, Host: rule.Host, Credentials: "include"},
		{Transport: networkExtensionRender, Host: "*.example"},
		{Transport: networkExtensionRender, Host: rule.Host, Context: "https://api.example/"},
	} {
		if validateFeedNetworkAccess("render", request.Method, request.URL, &bad, false) == nil {
			t.Fatalf("accepted invalid rule: %+v", bad)
		}
	}
	if validateFeedNetworkAccess("render", http.MethodPost, request.URL, &rule, false) == nil {
		t.Fatal("accepted POST render")
	}
	request.Header.Set("X-Custom", "value")
	server := &Server{browsers: &browsers{}}
	if _, err := server.sendNetworkRequest(request, &rule, &BrowserLease{}, nil, nil, nil); err == nil || !strings.Contains(err.Error(), "headers") {
		t.Fatalf("unexpected custom header result: %v", err)
	}
}
