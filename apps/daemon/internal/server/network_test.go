package server

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"
)

func TestSourceNetworkPolicy(t *testing.T) {
	for _, test := range []struct {
		name, address string
		hosts         []string
		allowed       bool
	}{
		{"exact", "https://api.example.test/items", []string{"api.example.test"}, true},
		{"normalized", "https://API.EXAMPLE.TEST/items", []string{" API.example.test "}, true},
		{"subdomain", "https://api.example.test/items", []string{"*.example.test"}, true},
		{"apex", "https://example.test/items", []string{"*.example.test"}, true},
		{"suffix", "https://notexample.test/items", []string{"*.example.test"}, false},
		{"undeclared", "https://other.test/items", []string{"example.test"}, false},
		{"empty", "https://example.test/items", nil, false},
		{"any", "http://127.0.0.1/items", []string{"*"}, true},
		{"protocol", "file:///tmp/items", []string{"*"}, false},
		{"invalid", "http://", []string{"*"}, false},
	} {
		t.Run(test.name, func(t *testing.T) {
			err := (sourceTransport{hosts: test.hosts}).checkURL(test.address)
			if (err == nil) != test.allowed {
				t.Fatalf("Network policy: allowed=%v error=%v", test.allowed, err)
			}
		})
	}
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
	source := fmt.Sprintf(`
const feeds={};
for(const transport of ["browser","native"]){
  for(const operation of ["allowed","blocked","abort"]){
    feeds[transport+"-"+operation]={capabilities:{network:["127.0.0.1"]},loader:{type:"custom",load:async(_,{fetch,signal})=>{
      const url=operation==="blocked"?"https://undeclared.invalid/items":%q+(operation==="abort"?"/abort":"/items");
      const controller=new AbortController();
      if(operation==="abort")setTimeout(()=>controller.abort(),50);
      try{
        const response=await (transport==="browser"?fetch(url,{retry:0,timeout:false,signal:controller.signal}):globalThis.fetch(url,{signal:controller.signal}));
        const data=await response.json();
        return {items:[{url:"https://example.test/item",title:data.title}]};
      }catch(error){
        if(operation!=="abort")throw error;
        return {items:[{url:"https://example.test/item",title:error.name}]};
      }
    }}};
  }
}
export default {title:"Network",color:"blue",feeds};`, web.URL)
	if err := os.WriteFile(filepath.Join(sources, "network.mjs"), []byte(source), 0600); err != nil {
		t.Fatal(err)
	}
	app, err := Start(Options{Root: root, Resources: resources, Create: true})
	if err != nil {
		t.Fatal(err)
	}
	defer app.Close(context.Background())
	host, remote := net.Pipe()
	serverPeer, browser := newPeer(host), newPeer(remote)
	defer serverPeer.Close()
	defer browser.Close()
	ready := make(chan struct{}, 1)
	serverPeer.register = app.browsers.register
	browser.register = func(_ *Peer, input Object) error {
		if input["type"] == "ready" {
			ready <- struct{}{}
		}
		return nil
	}
	browser.handler = func(ctx context.Context, _ string, input json.RawMessage, _ *Peer) (any, error) {
		var frame struct{ Request Object }
		if err := json.Unmarshal(input, &frame); err != nil {
			return nil, err
		}
		request := frame.Request
		if request["name"] != "browser.fetch" {
			return nil, fmt.Errorf("Unexpected browser operation %v", request["name"])
		}
		browserRequests.Add(1)
		address := text(object(request["input"])["url"])
		if address == web.URL+"/abort" {
			<-ctx.Done()
			browserCanceled <- struct{}{}
			return nil, ctx.Err()
		}
		return Object{"url": address, "status": 200, "statusText": "OK", "headers": []any{}, "body": base64.StdEncoding.EncodeToString([]byte(`{"title":"browser"}`))}, nil
	}
	go serverPeer.read()
	go browser.read()
	if err := browser.Send(Object{"type": "register", "protocolVersion": contracts.ProtocolVersion, "browser": Object{"id": "network-test", "browser": "Test", "extensionVersion": "1"}}); err != nil {
		t.Fatal(err)
	}
	select {
	case <-ready:
	case <-time.After(time.Second):
		t.Fatal("Browser registration timed out")
	}
	for _, transport := range []string{"browser", "native"} {
		for _, operation := range []string{"allowed", "blocked", "abort"} {
			t.Run(transport+"/"+operation, func(t *testing.T) {
				if operation == "abort" {
					time.Sleep(defaultRequestPolicy.window)
				}
				beforeNative, beforeBrowser := nativeRequests.Load(), browserRequests.Load()
				ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
				defer cancel()
				load, err := app.loadFeed(ctx, "network:"+transport+"-"+operation, Object{}, "", nil)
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
				expected := transport
				if operation == "abort" {
					expected = "AbortError"
				}
				if feedText(item["title"]) != expected {
					t.Fatalf("Unexpected transport result: %s", raw(item))
				}
				if transport == "browser" && nativeRequests.Load() != beforeNative || transport == "native" && browserRequests.Load() != beforeBrowser {
					t.Fatal("Request used the wrong fetch transport")
				}
				if operation == "abort" {
					canceled := nativeCanceled
					if transport == "browser" {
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
				output, err := app.engine.Run(ctx, "execute", Object{"kind": "eval", "script": fmt.Sprintf(`return await client.fetch.get(%q,{retry:0}).json()`, web.URL+"/items")}, root, app.scriptHost(), nil, parseXML)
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
				_, err := app.executeFeed(ctx, source, "browser-allowed", Object{}, app.browsers.Capture(), nil)
				return err
			},
			func() error {
				_, err := app.executeFeed(ctx, source, "native-allowed", Object{}, app.browsers.Capture(), nil)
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
				return app.SDK(ctx, Object{"version": 1, "method": "actions.execute", "name": "developer.fetch", "input": Object{"url": web.URL + "/items", "method": "GET", "headers": []any{}, "timeoutMs": 10000}}, func(any) error { return nil })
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
