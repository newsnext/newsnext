package server

import (
	"context"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/MoeForge/moego/json"
	"newsnext/server/internal/script"
)

func TestContracts(t *testing.T) {
	if err := initializeContracts(); err != nil {
		t.Fatal(err)
	}
	if err := validate("board.create.input", Object{"name": "Test", "typo": true}); err == nil {
		t.Fatal("Unknown input field accepted")
	}
}
func TestHistoryRetentionAndLease(t *testing.T) {
	if err := initializeContracts(); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "newsnext.history.db")
	db, err := openDatabase(path, false, true)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if other, err := openDatabase(path, false, false); err == nil {
		other.Close()
		t.Fatal("Second writer acquired the lease")
	}
	load := Load{Params: Object{}, FetchedAt: 1000, Result: FeedResult{Feed: Object{"id": "example:feed", "version": 1, "metadata": Object{"type": "ranking"}}, Items: []json.RawMessage{raw(Object{"url": "https://example.test/1", "title": "First", "stats": Object{"score": 1}})}}}
	if ok, err := db.Retain("scope", load); err != nil || !ok {
		t.Fatalf("retain: %v %v", ok, err)
	}
	if ok, err := db.Retain("scope", load); err != nil || ok {
		t.Fatalf("duplicate: %v %v", ok, err)
	}
	page, err := db.QueryHistory(context.Background(), Object{"type": "datasets"})
	if err != nil {
		t.Fatal(err)
	}
	datasets := object(page)["datasets"].([]Dataset)
	if len(datasets) != 1 || datasets[0].ObservationCount != 1 {
		t.Fatalf("datasets: %#v", datasets)
	}
	observation, err := db.observation(context.Background(), datasets[0].ID, 1000)
	if err != nil {
		t.Fatal(err)
	}
	if len(array(object(observation["observation"])["items"])) != 1 {
		t.Fatal("Snapshot items missing")
	}
}
func TestMoejsSDK(t *testing.T) {
	directory, err := filepath.Abs("../../dist")
	if err != nil {
		t.Fatal(err)
	}
	engine := script.New(directory)
	defer engine.Close()
	output, err := engine.Run(context.Background(), "execute", Object{"kind": "eval", "script": "const status = await client.status(); return { ready: status.ready };"}, t.TempDir(), script.Host{SDK: func(_ context.Context, request Object, yield func(any) error) error {
		if request["method"] != "status" {
			return fmt.Errorf("Unexpected SDK request %v", request["method"])
		}
		return yield(Object{"ready": true})
	}}, nil)
	if err != nil {
		t.Fatal(err)
	}
	var result Object
	if json.Unmarshal(output.Value, &result) != nil || object(result["result"])["ready"] != true {
		t.Fatalf("SDK result: %s", output.Value)
	}
}

func TestNativeServer(t *testing.T) {
	t.Setenv("NEWSNEXT_WEB_PORT", "0")
	t.Setenv("NEWSNEXT_WEB_HOST", "127.0.0.1")
	root := t.TempDir()
	resources, _ := filepath.Abs("../../dist")
	sources := filepath.Join(root, "sources")
	if err := os.MkdirAll(sources, 0700); err != nil {
		t.Fatal(err)
	}
	directory := filepath.Join(sources, "local")
	if err := os.MkdirAll(directory, 0700); err != nil {
		t.Fatal(err)
	}
	if err := writePrivate(filepath.Join(directory, "source.json"), Object{"title": "Local", "color": "slate", "feeds": []any{Object{"id": "feed",
		"params":   Object{"page": Object{"type": "number", "title": "Page", "default": 1}},
		"metadata": Object{"title": []string{"Page {{ feed.params.page }}"}},
		"loader":   Object{"type": "custom", "load": "./loaders.mjs#loadFeed"},
	}}}); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(directory, "loaders.mjs"), []byte(`export async function loadFeed(){return {items:[{url:"https://example.test/1",title:"Hello"}]}}`), 0600); err != nil {
		t.Fatal(err)
	}
	service, err := Start(Options{Root: root, Resources: resources, Create: true})
	if err != nil {
		t.Fatal(err)
	}
	authorizeTestDesktop(service, "test-desktop-session")
	defer service.Close(context.Background())
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	status, err := Call(ctx, service.Config.Endpoint, "status", Object{})
	if err != nil {
		t.Fatal(err)
	}
	if number(object(status)["sourceCount"]) != 1 {
		t.Fatalf("Source not discovered: %s; logs: %s", raw(status), raw(service.logs.list(50)))
	}
	boards, err := service.Action(ctx, "board.list", Object{})
	if err != nil {
		t.Fatal(err)
	}
	boardID := text(object(array(boards)[0])["id"])
	if boardID == "" {
		boardID = text(object(array(boards)[0])["boardId"])
	}
	created, err := service.Action(ctx, "liveCard.create", Object{"boardId": boardID, "feedId": "local:feed", "patch": Object{"params": Object{"page": "02"}}})
	if err != nil {
		t.Fatal(err)
	}
	cardID := text(object(created)["cardId"])
	read, err := service.Action(ctx, "liveCard.readSnapshot", Object{"cardId": cardID})
	if err != nil || object(read)["content"] != nil || feedText(object(object(read)["metadata"])["title"]) != "Page 2" {
		t.Fatalf("Read resolved metadata without loading the Feed: %s, %v", raw(read), err)
	}
	state, err := service.Action(ctx, "liveCard.load", Object{"cardId": cardID})
	if err != nil {
		t.Fatal(err)
	}
	if object(state)["content"] == nil {
		t.Fatalf("Missing snapshot: %s", raw(state))
	}
	if text(object(state)["inputKey"]) != canonical([]any{Object{"feedId": "local:feed", "params": Object{"page": "02"}}}) {
		t.Fatalf("Load result did not identify the stored request: %s", raw(state))
	}
	if _, err := service.Action(ctx, "liveCard.configure", Object{"cardId": cardID, "patch": Object{"params": Object{"page": "2"}}}); err != nil {
		t.Fatal(err)
	}
	read, err = service.Action(ctx, "liveCard.readSnapshot", Object{"cardId": cardID})
	if err != nil || text(object(read)["inputKey"]) != canonical([]any{Object{"feedId": "local:feed", "params": Object{"page": "2"}}}) {
		t.Fatalf("Snapshot read did not identify the current request: %s, %v", raw(read), err)
	}
	var saved Load
	if err := json.Unmarshal(raw(object(read)["content"]), &saved); err != nil || number(saved.Params["page"]) != 2 || feedText(object(object(read)["metadata"])["title"]) != "Page 2" {
		t.Fatalf("Equivalent raw params did not retain the normalized snapshot: %s, %v", raw(read), err)
	}
	output, err := service.Call(ctx, "javascript.eval", Object{"script": "return (await client.actions.board.list()).length"})
	if err != nil {
		t.Fatal(err)
	}
	if object(output)["stdout"] != "1\n" {
		t.Fatalf("SDK: %s", raw(output))
	}
	request, _ := http.NewRequestWithContext(ctx, "POST", service.URL()+"/api/rpc", strings.NewReader(`{"method":"app.state"}`))
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("X-NewsNext-Client", "web")
	request.Header.Set("Origin", "mygo://localhost")
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	response.Body.Close()
	if response.StatusCode != 403 {
		t.Fatalf("Desktop token bypass: %d", response.StatusCode)
	}
	request, _ = http.NewRequestWithContext(ctx, "POST", service.URL()+"/api/rpc", strings.NewReader(`{"method":"app.state"}`))
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("X-NewsNext-Client", "web")
	request.Header.Set("Origin", "mygo://localhost")
	request.Header.Set("Authorization", "Bearer test-desktop-session")
	response, err = http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	response.Body.Close()
	if response.StatusCode != 200 {
		t.Fatalf("Desktop request failed: %d", response.StatusCode)
	}
}
