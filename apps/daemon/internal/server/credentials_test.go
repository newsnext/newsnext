package server

import (
	"context"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestSecretFeedCanLoadDirectMediaWithoutGivingItsLoaderDirectAccess(t *testing.T) {
	app := browserTestApp(t)
	directory := filepath.Join(app.Config.Sources, "private")
	if err := os.MkdirAll(directory, 0700); err != nil {
		t.Fatal(err)
	}
	const feedID = "private:feed"
	const mediaURL = "https://media.example.test/image.png"
	definition := Object{"title": "Private", "color": "blue", "feeds": []any{Object{
		"id":      "feed",
		"loader":  Object{"type": "custom", "load": "./loader.js#load"},
		"secrets": []any{Object{"type": "cookie", "key": "token", "origin": "https://example.test", "itemKey": "token"}},
		"network": append(testNetwork("https://example.test", networkExtensionBackground), testNetwork("https://media.example.test", networkDirect)...),
	}}}
	if err := writePrivate(filepath.Join(directory, "source.json"), definition); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(directory, "loader.js"), []byte(`export async function load(_, ctx) {
  await ctx.fetch("`+mediaURL+`", { headers: { Authorization: ctx.secrets.token } })
  throw new Error("Unexpected direct access")
}`), 0600); err != nil {
		t.Fatal(err)
	}
	ctx := t.Context()
	if err := app.catalog.Refresh(ctx); err != nil {
		t.Fatal(err)
	}
	app.imageTransport = requestRoundTripper(func(request *http.Request) (*http.Response, error) {
		if request.URL.String() != mediaURL || request.Header.Get("Authorization") != "" {
			return nil, fmt.Errorf("Unexpected media request")
		}
		response := testHTTPResponse(mediaURL, http.StatusOK, []byte("image"))
		response.Header.Set("Content-Type", "image/png")
		return response, nil
	})
	if result, transport, err := app.loadImage(ctx, mediaURL, feedID); err != nil || transport != networkDirect || string(result.body) != "image" {
		t.Fatalf("Public media failed without a connected browser: %s, %v", transport, err)
	}
	if available, requiresBrowser := app.collectionFeed(feedID); !available || !requiresBrowser {
		t.Fatal("Collection lost its browser requirement")
	}
	var directCalls atomic.Int32
	app.httpClient.Transport = requestRoundTripper(func(*http.Request) (*http.Response, error) {
		directCalls.Add(1)
		return nil, fmt.Errorf("Unexpected native loader request")
	})
	connectTestBrowser(t, app, "credentials-browser", func(_ context.Context, name string, _ Object) (any, error) {
		if name != "browser.secrets" {
			return nil, fmt.Errorf("Unexpected browser command %q", name)
		}
		return Object{"token": "temporary-token"}, nil
	})
	if _, err := app.loadFeed(ctx, feedID, Object{}, "", nil); err == nil || !strings.Contains(err.Error(), "requires an extension transport") || directCalls.Load() != 0 {
		t.Fatalf("Loader should reject the direct rule before sending: %v", err)
	}
}

func TestSourceRetriesMatchingTabHTTPErrorWithRenewedCredential(t *testing.T) {
	for _, test := range []struct {
		name          string
		refreshWhen   any
		firstStatus   int
		renewed       string
		secondStatus  int
		wantFetches   int32
		wantRefreshes int32
	}{
		{"renewed", 401, 401, "renewed-token", 200, 2, 1},
		{"unchanged", 401, 401, "rejected-token", 0, 1, 1},
		{"still unauthorized", 401, 401, "renewed-token", 401, 2, 1},
		{"unmatched status", 401, 403, "", 0, 1, 0},
		{"403 in configured array", []int{401, 403}, 403, "renewed-token", 200, 2, 1},
	} {
		t.Run(test.name, func(t *testing.T) {
			app := browserTestApp(t)
			directory := filepath.Join(app.Config.Sources, "private")
			if err := os.MkdirAll(directory, 0700); err != nil {
				t.Fatal(err)
			}
			const page = "https://example.test/home"
			const endpoint = "https://api.example.test/feed"
			definition := Object{"title": "Private", "color": "blue", "feeds": []any{Object{
				"id":     "feed",
				"loader": Object{"type": "custom", "load": "./loader.js#load"},
				"secrets": []any{Object{
					"type": "localStorage", "key": "token", "origin": "https://example.test", "itemKey": "token", "cache": false, "refreshWhen": test.refreshWhen,
				}},
				"network": []any{Object{
					"condition": Object{"origin": "https://api.example.test", "methods": []string{"POST"}},
					"action":    Object{"transport": "extension.tab", "tabUrl": page},
				}},
			}}}
			if err := writePrivate(filepath.Join(directory, "source.json"), definition); err != nil {
				t.Fatal(err)
			}
			code := `import { FeedLoginRequiredError } from '@newsnext/sdk/source';
export async function load(_, ctx) {
  const response = await ctx.fetch('` + endpoint + `', { method: 'POST', headers: { Authorization: ctx.secrets.token }, throwHttpErrors: false });
  if (!response.ok) throw new FeedLoginRequiredError('https://example.test');
  return { items: [{ title: 'Renewed', url: 'https://example.test/item' }] };
}`
			if err := os.WriteFile(filepath.Join(directory, "loader.js"), []byte(code), 0600); err != nil {
				t.Fatal(err)
			}
			ctx := t.Context()
			if err := app.catalog.Refresh(ctx); err != nil {
				t.Fatal(err)
			}
			var fetches, refreshes atomic.Int32
			connectTestBrowser(t, app, "credentials-browser", func(_ context.Context, name string, input Object) (any, error) {
				switch name {
				case "browser.secrets":
					if object(input["tabUrls"])["https://example.test"] != page {
						return nil, fmt.Errorf("missing credential tab")
					}
					if input["rejected"] == nil {
						return Object{"token": "rejected-token"}, nil
					}
					if object(input["rejected"])["token"] != "rejected-token" {
						return nil, fmt.Errorf("unexpected rejected credential")
					}
					refreshes.Add(1)
					return Object{"token": test.renewed}, nil
				case "browser.fetch":
					var status int
					var token string
					if fetches.Add(1) == 1 {
						status, token = test.firstStatus, "rejected-token"
					} else {
						status, token = test.secondStatus, test.renewed
					}
					hasToken := slices.ContainsFunc(array(input["headers"]), func(value any) bool {
						pair := array(value)
						return len(pair) == 2 && strings.EqualFold(text(pair[0]), "Authorization") && text(pair[1]) == token
					})
					if !strings.EqualFold(text(input["method"]), "POST") || !hasToken {
						return nil, fmt.Errorf("unexpected collection request")
					}
					return testHTTPResponse(endpoint, status, []byte(`{}`)), nil
				}
				return nil, fmt.Errorf("unexpected browser operation %s", name)
			})
			_, err := app.loadFeed(ctx, "private:feed", Object{}, "", nil)
			if test.secondStatus == 200 {
				if err != nil {
					t.Fatal(err)
				}
			} else if err == nil || errorValue(err).Code != "FEED_LOGIN_REQUIRED" {
				t.Fatalf("expected login required, got %v", err)
			}
			if fetches.Load() != test.wantFetches || refreshes.Load() != test.wantRefreshes {
				t.Fatalf("got %d fetches and %d refreshes", fetches.Load(), refreshes.Load())
			}
		})
	}
}

func TestSourceSecretsStayTemporaryAndUpdatesReturnToTheBrowser(t *testing.T) {
	app := browserTestApp(t)
	entry := filepath.Join(app.Config.Sources, "private", "loaders.mjs")
	if err := os.MkdirAll(filepath.Dir(entry), 0700); err != nil {
		t.Fatal(err)
	}
	code := `export const feed = async(_,ctx)=>{
    if(ctx.secrets.token !== 'temporary-original-token') throw new Error('Missing temporary credential');
    if('updateSecrets' in ctx) throw new Error('Retired credential callback remains available');
    ctx.secrets.token = 'temporary-refreshed-token';
    Object.assign(ctx.secrets, {uncached:'temporary-uncached-token', undeclared:'temporary-undeclared-token'});
    if(ctx.secrets.token !== 'temporary-refreshed-token') throw new Error('Credential assignment was not immediately readable');
    return {items:[{title:'Business data',url:'https://example.test/post'}]};
   };
export const failure = async(_,ctx)=>{
    const original = ctx.secrets.token;
    ctx.secrets.token = 'temporary-intermediate-token';
    const intermediate = ctx.secrets.token;
    Object.defineProperty(ctx.secrets,'token',{value:'temporary-refreshed-token'});
    Object.assign(ctx.secrets, {uncached:'temporary-uncached-token', undeclared:'temporary-undeclared-token'});
    throw new Error([original,intermediate,ctx.secrets.token,ctx.secrets.uncached,ctx.secrets.undeclared].join(' '));
   };
export const clear = async(_,ctx)=>{
    ctx.secrets.token = undefined;
    ctx.secrets.removable = 'temporary-deleted-token';
    delete ctx.secrets.removable;
    if(ctx.secrets.token !== undefined || 'removable' in ctx.secrets) throw new Error('Credential removal was not immediately readable');
    return {items:[{title:'Business data',url:'https://example.test/post'}]};
   };
export const unchanged = async()=>({items:[{title:'Business data',url:'https://example.test/post'}]});
export const rejected = async(_,ctx)=>{
    ctx.secrets.token = 'temporary-rejected-token';
    return {items:[{title:'Business data',url:'https://example.test/post'}]};
   };`
	definition := Object{"title": "Private", "color": "blue", "snippets": Object{"common": Object{"network": testNetwork("https://example.test", networkExtensionBackground), "loader": Object{"type": "custom"}, "secrets": []any{
		Object{"type": "cookie", "key": "token", "origin": "https://example.test", "itemKey": "token"},
		Object{"type": "cookie", "key": "removable", "origin": "https://example.test", "itemKey": "removable", "required": false},
		Object{"type": "cookie", "key": "uncached", "origin": "https://example.test", "itemKey": "uncached", "cache": false, "required": false},
	}}}, "feeds": []any{Object{"use": []string{"common"}, "id": "feed", "loader": Object{"load": "./loaders.mjs#feed"}}, Object{"use": []string{"common"}, "id": "failure", "loader": Object{"load": "./loaders.mjs#failure"}}, Object{"use": []string{"common"}, "id": "clear", "loader": Object{"load": "./loaders.mjs#clear"}}, Object{"use": []string{"common"}, "id": "unchanged", "loader": Object{"load": "./loaders.mjs#unchanged"}}, Object{"use": []string{"common"}, "id": "rejected", "loader": Object{"load": "./loaders.mjs#rejected"}}}}
	if err := writePrivate(filepath.Join(filepath.Dir(entry), "source.json"), definition); err != nil {
		t.Fatal(err)
	}

	if err := os.WriteFile(entry, []byte(code), 0600); err != nil {
		t.Fatal(err)
	}
	if err := app.catalog.Refresh(context.Background()); err != nil {
		t.Fatal(err)
	}
	updated := make(chan Object, 4)
	connectTestBrowser(t, app, "credentials-browser", func(_ context.Context, method string, input Object) (any, error) {
		if method != "browser.secrets" || input["scope"] != "private" {
			return nil, fmt.Errorf("unexpected credential operation")
		}
		if updates := object(input["updates"]); len(updates) != 0 {
			if updates["token"] == "temporary-rejected-token" {
				return nil, fmt.Errorf("Browser rejected temporary-rejected-token")
			}
			updated <- updates
			return nil, nil
		}
		return Object{"token": "temporary-original-token"}, nil
	})
	if _, err := app.loadFeed(context.Background(), "private:feed", Object{}, "", nil); err != nil {
		t.Fatal(err)
	}
	select {
	case values := <-updated:
		if len(values) != 1 || values["token"] != "temporary-refreshed-token" {
			t.Fatal("refresh did not reach browser")
		}
	default:
		t.Fatal("refresh was not returned to browser")
	}
	if _, err := app.loadFeed(context.Background(), "private:failure", Object{}, "", nil); err == nil || strings.Contains(err.Error(), "temporary-") {
		t.Fatal("credential was retained in a persisted Feed failure", err)
	} else {
		app.logs.write("warn", "test", err.Error())
	}
	select {
	case values := <-updated:
		if len(values) != 1 || values["token"] != "temporary-refreshed-token" {
			t.Fatal("failed loader did not return only its final cacheable value")
		}
	default:
		t.Fatal("failed loader discarded refreshed credentials")
	}
	if _, err := app.loadFeed(context.Background(), "private:clear", Object{}, "", nil); err != nil {
		t.Fatal(err)
	}
	select {
	case values := <-updated:
		if len(values) != 2 || values["token"] != "" || values["removable"] != "" {
			t.Fatal("credential deletion did not clear browser overrides")
		}
	default:
		t.Fatal("credential deletion was not returned to browser")
	}
	if _, err := app.loadFeed(context.Background(), "private:unchanged", Object{}, "", nil); err != nil {
		t.Fatal(err)
	}
	select {
	case <-updated:
		t.Fatal("an unchanged credential snapshot caused a browser write")
	default:
	}
	if _, err := app.loadFeed(context.Background(), "private:rejected", Object{}, "", nil); err == nil || errorValue(err).Code != "BROWSER_REQUEST_FAILED" || strings.Contains(err.Error(), "temporary-") {
		t.Fatal("browser write failure was lost or retained credentials", err)
	}
	if err := filepath.WalkDir(app.Config.Root, func(path string, entry os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if entry.IsDir() || path == filepath.Join(app.Config.Sources, "private", "loaders.mjs") {
			return nil
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		if strings.Contains(string(data), "temporary-") {
			return fmt.Errorf("credential persisted in %s", filepath.Base(path))
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
}

func TestSourceSecretChangesKeepTheirExecutionBrowser(t *testing.T) {
	for _, action := range []string{"cancel", "switch"} {
		t.Run(action, func(t *testing.T) {
			app := browserTestApp(t)
			ready := make(chan struct{})
			entry := filepath.Join(app.Config.Sources, "private", "loaders.mjs")
			if err := os.MkdirAll(filepath.Dir(entry), 0700); err != nil {
				t.Fatal(err)
			}
			code := `export const loadFeed=async(_,ctx)=>{
  ctx.secrets.token='temporary-refreshed-token';
  await ctx.fetch('https://example.test/ready',{retry:0});
  return {items:[{title:'Business data',url:'https://example.test/post'}]};
 }`
			if err := os.WriteFile(entry, []byte(code), 0600); err != nil {
				t.Fatal(err)
			}
			if err := writePrivate(filepath.Join(filepath.Dir(entry), "source.json"), Object{"title": "Private", "color": "blue", "feeds": []any{Object{"id": "feed", "network": testNetwork("https://example.test", networkExtensionBackground), "secrets": []any{Object{"type": "cookie", "key": "token", "origin": "https://example.test", "itemKey": "token"}}, "loader": Object{"type": "custom", "load": "./loaders.mjs#loadFeed"}}}}); err != nil {
				t.Fatal(err)
			}

			if err := app.catalog.Refresh(context.Background()); err != nil {
				t.Fatal(err)
			}
			var writes atomic.Int32
			for _, name := range []string{"original", "replacement"} {
				connectTestBrowser(t, app, name, func(ctx context.Context, method string, input Object) (any, error) {
					if method == "browser.fetch" {
						close(ready)
						<-ctx.Done()
						return nil, ctx.Err()
					}
					if method != "browser.secrets" {
						return nil, fmt.Errorf("unexpected browser operation")
					}
					if len(object(input["updates"])) != 0 {
						writes.Add(1)
					}
					return Object{"token": "temporary-original-token"}, nil
				})
			}
			if _, err := app.browsers.Select("original"); err != nil {
				t.Fatal(err)
			}
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			source, err := app.catalog.Resolve(ctx, "private")
			if err != nil {
				t.Fatal(err)
			}
			lease := app.browsers.Capture()
			done := make(chan error, 1)
			go func() {
				_, err := app.executeSourceFeed(ctx, source, "feed", Object{}, lease, nil)
				done <- err
			}()
			select {
			case <-ready:
			case err := <-done:
				t.Fatal("loader exited before mutating credentials", err)
			case <-ctx.Done():
				t.Fatal("loader never mutated credentials")
			}
			if action == "cancel" {
				cancel()
			} else if _, err := app.browsers.Select("replacement"); err != nil {
				t.Fatal(err)
			}
			select {
			case err := <-done:
				if err == nil || writes.Load() != 0 {
					t.Fatal("retired execution wrote browser credentials", err)
				}
				if action == "switch" && errorValue(err).Code != "BROWSER_CHANGED" {
					t.Fatal("browser switch lost its structured failure", err)
				}
			case <-time.After(5 * time.Second):
				t.Fatal("retired execution did not finish")
			}
		})
	}
}
