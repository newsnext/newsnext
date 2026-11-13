package server

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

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
	definition := Object{"title": "Private", "color": "blue", "snippets": Object{"common": Object{"loader": Object{"type": "custom"}, "secrets": []any{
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
			ready, resume := filepath.Join(app.Config.Root, "ready"), filepath.Join(app.Config.Root, "resume")
			entry := filepath.Join(app.Config.Sources, "private", "loaders.mjs")
			if err := os.MkdirAll(filepath.Dir(entry), 0700); err != nil {
				t.Fatal(err)
			}
			code := fmt.Sprintf(`import {readFile,writeFile} from 'node:fs/promises'; export const loadFeed=async(_,ctx)=>{
  ctx.secrets.token='temporary-refreshed-token';
  await writeFile(%q,'ready');
  while(!await readFile(%q).then(()=>true,()=>false)) await new Promise(resolve=>setTimeout(resolve,5));
  return {items:[{title:'Business data',url:'https://example.test/post'}]};
 }`, ready, resume)
			if err := os.WriteFile(entry, []byte(code), 0600); err != nil {
				t.Fatal(err)
			}
			if err := writePrivate(filepath.Join(filepath.Dir(entry), "source.json"), Object{"title": "Private", "color": "blue", "feeds": []any{Object{"id": "feed", "secrets": []any{Object{"type": "cookie", "key": "token", "origin": "https://example.test", "itemKey": "token"}}, "loader": Object{"type": "custom", "load": "./loaders.mjs#loadFeed"}}}}); err != nil {
				t.Fatal(err)
			}

			if err := app.catalog.Refresh(context.Background()); err != nil {
				t.Fatal(err)
			}
			var writes atomic.Int32
			for _, name := range []string{"original", "replacement"} {
				connectTestBrowser(t, app, name, func(_ context.Context, method string, input Object) (any, error) {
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
			for {
				if _, err := os.Stat(ready); err == nil {
					break
				}
				select {
				case err := <-done:
					t.Fatal("loader exited before mutating credentials", err)
				case <-ctx.Done():
					t.Fatal("loader never mutated credentials")
				case <-time.After(5 * time.Millisecond):
				}
			}
			if action == "cancel" {
				cancel()
			} else if _, err := app.browsers.Select("replacement"); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(resume, []byte("resume"), 0600); err != nil {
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
