package script

import (
	"context"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"newsnext/server/internal/requestpolicy"
)

func TestWidgetPluginLocalCalls(t *testing.T) {
	resources, _ := filepath.Abs("../../dist")
	engine := New(resources)
	defer engine.Close()
	fixture := func(src string) string {
		t.Helper()
		entry := filepath.Join(t.TempDir(), "index.js")
		if err := os.WriteFile(entry, []byte(src), 0600); err != nil {
			t.Fatal(err)
		}
		return entry
	}
	entry := fixture(`
 import * as sdk from "@newsnext/sdk"
 export default {setup(ctx){
   if (sdk.client || sdk.createClient || globalThis.__newsnextTransport || globalThis.__newsnextPlugins || globalThis.fetch)
     throw Error("caller bindings visible")
   globalThis.loads = (globalThis.loads || 0) + 1
   let calls = 0
   ctx.registerActions({
     async read({label},{fetch,signal}) {
       const call = ++calls
       const reply = await fetch.extend({retry:0})("https://example.org", {headers: {"X-NewsNext-Invocation":"wrong"}}).text()
       signal.throwIfAborted()
       return [call, label, reply]
     },
     async wait(_, {signal}) {
       await new Promise(resolve => signal.addEventListener("abort",resolve,{once:true}))
       signal.throwIfAborted()
     }
   })
 }}`)
	widget := fixture(`
 export async function load(_, {client,fetch}){
   if (globalThis.loads) throw Error("Plugin loaded eagerly")
   const {sample}=client.actions
   const stop = new AbortController()
   const pending = sample.wait({}, {signal:stop.signal}).catch(err=>err.name)
   const a=sample.read({label:"one"})
   const b=client.actions.execute("sample.read",{label:"two"})
   const direct=fetch("https://example.org",{headers:{"X-NewsNext-Invocation":"wrong"}}).text()
   await Promise.resolve()
   stop.abort()
   const timed=sample.wait({},{timeoutMs:30}).catch(err=>err.code)
   return [await pending,await a,await b,await direct,await timed,globalThis.loads]
 }`)
	action := PluginAction{Entry: entry, Begin: func(ctx context.Context, input Object) (PluginCall, error) {
		label, _ := input["label"].(string)
		return PluginCall{Fetch: func(req *http.Request, opts requestpolicy.Options) (*http.Response, error) {
			if req.Header.Get("X-NewsNext-Invocation") != "" || opts.Retry == nil || *opts.Retry != 0 {
				t.Errorf("wrong fetch policy: %v %v", req.Header, opts)
			}
			return fetchRoute("plugin-" + label).RoundTrip(req)
		}, Finish: func(value any, deps map[string]string) (any, bool, error) {
			if deps[entry] == "" || deps[widget] != "" {
				return nil, false, errors.New("wrong Plugin dependencies")
			}
			return value, false, nil
		}}, nil
	}}
	host := Host{
		Fetch:   requestpolicy.Standard(fetchRoute("widget").RoundTrip),
		SDK:     func(context.Context, Object, func(any) error) error { return errors.New("unexpected SDK transport") },
		Plugins: map[string]PluginAction{"sample.read": action, "sample.wait": action},
	}
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	for range 2 {
		result, err := engine.Run(ctx, "loadWidget", Object{"module": widget, "exportName": "load", "context": Object{}}, filepath.Dir(widget), host)
		if err != nil || string(result.Value) != `["AbortError",[1,"one","plugin-one"],[2,"two","plugin-two"],"widget","TIMEOUT",1]` {
			t.Fatal(string(result.Value), err)
		}
		if result.Dependencies[widget] == "" || result.Dependencies[entry] != "" {
			t.Fatal("Plugin files leaked into widget module graph", result.Dependencies)
		}
	}
	for _, method := range []string{"evaluate", "loadWidget"} {
		code := `return import(` + strconv.Quote(entry) + `)`
		in := Object{"script": code}
		if method == "loadWidget" {
			probe := fixture("export async function load(){" + code + "}")
			in = Object{"module": probe, "exportName": "load", "context": Object{}}
			widget = probe
		}
		if _, err := engine.Run(ctx, method, in, filepath.Dir(widget), host); err == nil || !strings.Contains(err.Error(), "unavailable") && !strings.Contains(err.Error(), "imports must stay") {
			t.Fatal("unexpected direct import", method, err)
		}
	}
}
