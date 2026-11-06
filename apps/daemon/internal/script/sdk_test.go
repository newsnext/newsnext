package script

import (
	"context"
	"encoding/json"
	"fmt"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"
)

func TestSDKStreamOwnership(t *testing.T) {
	resources, err := filepath.Abs("../../dist")
	if err != nil {
		t.Fatal(err)
	}
	for _, test := range []struct {
		name, code string
		count      int32
	}{
		{"break", `let count=0;for await(const value of client.history.export({datasetId:'test'})){if(++count===2)break;}return count;`, 2},
		{"abandon", `const stream=client.history.export({datasetId:'test'});await stream.next();return 1;`, 1},
	} {
		t.Run(test.name, func(t *testing.T) {
			engine := New(resources)
			defer engine.Close()
			stopped := make(chan struct{})
			var produced atomic.Int32
			host := Host{SDK: func(ctx context.Context, request Object, yield func(any) error) error {
				defer close(stopped)
				if request["method"] != "history.export" {
					return fmt.Errorf("Unexpected SDK request %v", request["method"])
				}
				for range 10 {
					if err := yield(Object{"observedAt": produced.Add(1)}); err != nil {
						return err
					}
				}
				return nil
			}}
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			if _, err := engine.Run(ctx, "execute", Object{"kind": "eval", "script": test.code}, t.TempDir(), host, nil, nil); err != nil {
				t.Fatal(err)
			}
			select {
			case <-stopped:
			case <-time.After(time.Second):
				t.Fatal("SDK export outlived its consumer")
			}
			if produced.Load() != test.count {
				t.Fatalf("Export ran ahead of demand: got %d, want %d", produced.Load(), test.count)
			}
		})
	}
}

func TestSDKStreamAbortAndErrors(t *testing.T) {
	resources, err := filepath.Abs("../../dist")
	if err != nil {
		t.Fatal(err)
	}
	engine := New(resources)
	defer engine.Close()
	for _, aborting := range []bool{false, true} {
		name := "error"
		if aborting {
			name = "abort"
		}
		t.Run(name, func(t *testing.T) {
			stopped := make(chan struct{})
			host := Host{SDK: func(ctx context.Context, _ Object, _ func(any) error) error {
				defer close(stopped)
				if aborting {
					<-ctx.Done()
					return ctx.Err()
				}
				return &Error{Code: "FEED_LOGIN_REQUIRED", Message: "Sign in", LoginURL: "https://example.test/login"}
			}}
			code := `try{await client.status()}catch(error){return {code:error.code,loginUrl:error.loginUrl}}`
			if aborting {
				code = `const {createClient}=await import('@newsnext/sdk');const controller=new AbortController();const pending=createClient({signal:controller.signal}).status();setTimeout(()=>controller.abort(),20);try{await pending}catch(error){return {name:error.name}}`
			}
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			output, err := engine.Run(ctx, "execute", Object{"kind": "eval", "script": code}, t.TempDir(), host, nil, nil)
			if err != nil {
				t.Fatal(err)
			}
			var result struct {
				Result map[string]string `json:"result"`
			}
			if err := json.Unmarshal(output.Value, &result); err != nil {
				t.Fatal(err)
			}
			if aborting {
				if result.Result["name"] != "AbortError" {
					t.Fatalf("Signal cancellation lost: %s", output.Value)
				}
			} else if result.Result["code"] != "FEED_LOGIN_REQUIRED" || result.Result["loginUrl"] != "https://example.test/login" {
				t.Fatalf("Structured SDK error lost: %s", output.Value)
			}
			select {
			case <-stopped:
			case <-time.After(time.Second):
				t.Fatal("SDK request was not canceled")
			}
		})
	}
}
