package server

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/MoeForge/moego/json"
)

func testNetwork(origin, transport string) []any {
	scheme, host, _ := strings.Cut(origin, "://")
	rule := Object{"host": host}
	if scheme != "https" {
		rule["scheme"] = scheme
	}
	if transport != networkDirect {
		rule["transport"] = transport
	}
	return []any{rule}
}

func TestSourceNetworkPolicy(t *testing.T) {
	rule := feedNetworkRule{Host: "*.example.test", PathPrefix: "/items"}
	for _, test := range []struct {
		address string
		allowed bool
	}{
		{"https://API.EXAMPLE.TEST/items", true},
		{"https://example.test/items/sub", true},
		{"https://example.test:443/items", true},
		{"https://notexample.test/items", false},
		{"https://example.test/items2", false},
		{"https://example.test:8000/items", false},
		{"http://example.test/items", false},
		{"file:///tmp/items", false},
		{"https://user:pass@example.test/items", false},
		{"https://example.test/items/%2e%2e/other", false},
	} {
		t.Run(test.address, func(t *testing.T) {
			address, err := parseNetworkURL(test.address)
			var matched *feedNetworkRule
			if err == nil {
				matched, err = matchFeedNetwork([]feedNetworkRule{rule}, "GET", address)
			}
			if (err == nil && matched != nil) != test.allowed {
				t.Fatalf("Network policy: allowed=%v error=%v", test.allowed, err)
			}
		})
	}
	t.Run("encoded paths on host-only rules", func(t *testing.T) {
		address, err := parseNetworkURL("https://api.example.test/items/https%3A%2F%2Fexample.com%2Fphoto.png")
		if err != nil {
			t.Fatal(err)
		}
		hostOnly := feedNetworkRule{Host: "api.example.test"}
		match, err := matchFeedNetwork([]feedNetworkRule{hostOnly}, "GET", address)
		if match == nil || err != nil {
			t.Fatalf("Host-only rule rejected encoded media path: %v", err)
		}
		if _, err := matchFeedNetwork([]feedNetworkRule{hostOnly, rule}, "GET", address); err == nil {
			t.Fatal("A host-only rule bypassed a path condition")
		}
	})
	t.Run("first matching rule wins", func(t *testing.T) {
		address, err := parseNetworkURL("https://api.example.test/items")
		if err != nil {
			t.Fatal(err)
		}
		exact := feedNetworkRule{Host: "api.example.test", Path: "/items", Transport: networkExtensionBackground}
		for _, rules := range [][]feedNetworkRule{
			{rule, exact},
			{exact, rule},
		} {
			match, err := matchFeedNetwork(rules, http.MethodGet, address)
			if err != nil || match != &rules[0] {
				t.Fatalf("Expected first matching rule %+v, got %+v, %v", rules[0], match, err)
			}
		}
	})
}

func TestSourceFetchTransports(t *testing.T) {
	t.Setenv("NEWSNEXT_WEB_PORT", "0")
	t.Setenv("NEWSNEXT_WEB_HOST", "127.0.0.1")
	var nativeRequests, browserRequests atomic.Int32
	nativeCanceled, browserCanceled := make(chan struct{}, 1), make(chan struct{}, 1)
	web := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		nativeRequests.Add(1)
		if r.URL.Path == "/abort" {
			<-r.Context().Done()
			nativeCanceled <- struct{}{}
			return
		}
		fmt.Fprint(w, `{"title":"native"}`)
	}))
	defer web.Close()
	root := t.TempDir()
	resources, _ := filepath.Abs("../../dist")
	sources := filepath.Join(root, "sources")
	if err := os.MkdirAll(sources, 0700); err != nil {
		t.Fatal(err)
	}
	directory := filepath.Join(sources, "network")
	if err := os.MkdirAll(directory, 0700); err != nil {
		t.Fatal(err)
	}
	code := fmt.Sprintf(`async function loadFeed(operation,{fetch,signal}){
 const url=operation==="blocked"?"https://undeclared.invalid/items":%q+(operation==="abort"?"/abort":"/items");
 const controller=new AbortController();
 if(operation==="abort")setTimeout(()=>controller.abort(),50);
 try{
  const response=await fetch(url,{retry:0,timeout:false,signal:controller.signal});
  const data=await response.json();
  return {items:[{url:"https://example.test/item",title:data.title}]};
 }catch(error){
  if(operation!=="abort")throw error;
  return {items:[{url:"https://example.test/item",title:error.name}]};
 }
}`, web.URL)
	feeds := []any{}
	transports := []struct{ name, transport string }{{"background", networkExtensionBackground}, {"direct", networkDirect}}
	for _, route := range transports {
		for _, operation := range []string{"allowed", "blocked", "abort"} {
			name := route.name + "_" + operation
			code += fmt.Sprintf("\nexport const %s=(_,ctx)=>loadFeed(%q,ctx);", name, operation)
			feeds = append(feeds, Object{"use": []string{"common"}, "id": route.name + "-" + operation, "network": testNetwork(web.URL, route.transport), "loader": Object{"load": "./loaders.mjs#" + name}})
		}
	}
	if err := os.WriteFile(filepath.Join(directory, "loaders.mjs"), []byte(code), 0600); err != nil {
		t.Fatal(err)
	}
	if err := writePrivate(filepath.Join(directory, "source.json"), Object{"title": "Network", "color": "blue", "snippets": Object{"common": Object{"loader": Object{"type": "custom"}}}, "feeds": feeds}); err != nil {
		t.Fatal(err)
	}
	app, err := Start(Options{Root: root, Resources: resources, Create: true})
	if err != nil {
		t.Fatal(err)
	}
	defer app.Close(context.Background())
	connectTestBrowser(t, app, "network-test", func(ctx context.Context, name string, input Object) (any, error) {
		if name != "browser.fetch" {
			return nil, fmt.Errorf("Unexpected operation %s", name)
		}
		browserRequests.Add(1)
		address := text(input["url"])
		if address == web.URL+"/abort" {
			<-ctx.Done()
			browserCanceled <- struct{}{}
			return nil, ctx.Err()
		}
		return testHTTPResponse(address, 200, []byte(`{"title":"browser"}`)), nil
	})
	for _, route := range transports {
		transport := route.transport
		for _, operation := range []string{"allowed", "blocked", "abort"} {
			t.Run(transport+"/"+operation, func(t *testing.T) {
				if operation == "abort" {
					time.Sleep(defaultRequestPolicy.window)
				}
				beforeNative, beforeBrowser := nativeRequests.Load(), browserRequests.Load()
				ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
				defer cancel()
				load, err := app.loadFeed(ctx, "network:"+route.name+"-"+operation, Object{}, "", nil)
				if operation == "blocked" {
					if err == nil || nativeRequests.Load() != beforeNative || browserRequests.Load() != beforeBrowser {
						t.Fatalf("Undeclared request reached a transport: %v", err)
					}
					return
				}
				if err != nil {
					t.Fatal(err)
				}
				var item Object
				if len(load.Result.Items) != 1 || json.Unmarshal(load.Result.Items[0], &item) != nil {
					t.Fatalf("Invalid Feed result: %s", raw(load))
				}
				expected := "native"
				if transport == networkExtensionBackground {
					expected = "browser"
				}
				if operation == "abort" {
					expected = "AbortError"
				}
				if feedText(item["title"]) != expected {
					t.Fatalf("Unexpected transport result: %s", raw(item))
				}
				if transport == networkExtensionBackground && nativeRequests.Load() != beforeNative || transport == networkDirect && browserRequests.Load() != beforeBrowser {
					t.Fatal("Request used the wrong fetch transport")
				}
				if operation == "abort" {
					canceled := nativeCanceled
					if transport == networkExtensionBackground {
						canceled = browserCanceled
					}
					select {
					case <-canceled:
					case <-ctx.Done():
						t.Fatal("Request cancellation did not reach the fetch transport")
					}
				}
			})
		}
	}
	t.Run("sdk", func(t *testing.T) {
		before := browserRequests.Load()
		results := make(chan error, 4)
		for range 4 {
			go func() {
				ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
				defer cancel()
				output, err := app.engine.Run(ctx, "execute", Object{"kind": "eval", "script": fmt.Sprintf(`return await client.fetch.get(%q,{retry:0}).json()`, web.URL+"/items")}, root, app.scriptHost(), nil)
				if err == nil {
					var value Object
					if json.Unmarshal(output.Value, &value) != nil || object(value["result"])["title"] != "browser" {
						err = fmt.Errorf("Invalid SDK fetch result: %s", output.Value)
					}
				}
				results <- err
			}()
		}
		for range 4 {
			if err := <-results; err != nil {
				t.Error(err)
			}
		}
		if browserRequests.Load()-before != 4 {
			t.Fatal("SDK fetch did not send exactly one browser request per attempt")
		}
	})
	t.Run("sdk-native", func(t *testing.T) {
		beforeNative, beforeBrowser := nativeRequests.Load(), browserRequests.Load()
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		value, err := app.Call(ctx, "javascript.eval", Object{"script": fmt.Sprintf(`const {createFetch}=await import('@newsnext/sdk/fetch');return [await createFetch().get(%q,{retry:0}).json(),await client.fetch.extend({fetch:globalThis.fetch}).get(%q,{retry:0}).json()]`, web.URL+"/items", web.URL+"/items")})
		if err != nil {
			t.Fatal(err)
		}
		if text(object(value)["stdout"]) != "[{\"title\":\"native\"},{\"title\":\"native\"}]\n" || nativeRequests.Load()-beforeNative != 2 || browserRequests.Load() != beforeBrowser {
			t.Fatalf("SDK native fetch used the wrong transport: %s", raw(value))
		}
	})
	t.Run("shared-host-queue", func(t *testing.T) {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		release, err := app.networkQueue.acquire(ctx, web.URL)
		if err != nil {
			t.Fatal(err)
		}
		defer release()
		before := nativeRequests.Load() + browserRequests.Load()
		source, err := app.catalog.Resolve(ctx, "network")
		if err != nil || source == nil {
			t.Fatal("Source did not resolve", err)
		}
		calls := []func() error{
			func() error {
				_, err := app.executeSourceFeed(ctx, source, "background-allowed", Object{}, app.browsers.Capture(), nil)
				return err
			},
			func() error {
				_, err := app.executeSourceFeed(ctx, source, "direct-allowed", Object{}, app.browsers.Capture(), nil)
				return err
			},
			func() error {
				_, err := app.Call(ctx, "javascript.eval", Object{"script": fmt.Sprintf(`return await client.fetch.get(%q,{retry:0}).json()`, web.URL+"/items")})
				return err
			},
			func() error {
				_, err := app.Call(ctx, "javascript.eval", Object{"script": fmt.Sprintf(`return await client.fetch.extend({fetch:globalThis.fetch}).get(%q,{retry:0}).json()`, web.URL+"/items")})
				return err
			},
			func() error {
				request, _ := http.NewRequestWithContext(ctx, "GET", web.URL+"/items", nil)
				response, err := app.browsers.Fetch(request, nil)
				if err == nil {
					_, err = io.Copy(io.Discard, response.Body)
					response.Body.Close()
				}
				return err
			},
		}
		finished := make(chan error, len(calls))
		for _, call := range calls {
			go func() { finished <- call() }()
		}
		hostname, _ := requestHostname(web.URL)
		for {
			app.networkQueue.mu.Lock()
			waiting := len(app.networkQueue.hosts[hostname].waiters)
			app.networkQueue.mu.Unlock()
			if waiting == len(calls) {
				break
			}
			select {
			case <-ctx.Done():
				t.Fatalf("SDK/Source requests did not share one host queue: waiting=%d", waiting)
			case <-time.After(time.Millisecond):
			}
		}
		if nativeRequests.Load()+browserRequests.Load() != before {
			t.Fatal("A fetch transport bypassed the host queue")
		}
		release()
		for range calls {
			if err := <-finished; err != nil {
				t.Error(err)
			}
		}
		if nativeRequests.Load()+browserRequests.Load()-before != int32(len(calls)) {
			t.Fatal("Queued requests were lost or repeated")
		}
	})
}

func TestScriptBrowserFetchStructuredError(t *testing.T) {
	app := browserTestApp(t)
	value, err := app.Call(context.Background(), "javascript.eval", Object{"script": `try{await client.fetch.get('https://example.test/',{retry:0})}catch(error){return error.code}`})
	if err != nil || text(object(value)["stdout"]) != "\"BROWSER_DISCONNECTED\"\n" {
		t.Fatalf("Lost browser error code: %s %v", raw(value), err)
	}
}
