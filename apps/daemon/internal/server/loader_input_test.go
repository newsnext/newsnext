package server

import (
	"bytes"
	"compress/gzip"
	"context"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"
	"testing"

	"github.com/MoeForge/moego/json"

	"newsnext/server/internal/requestpolicy"
)

func TestLoaderInputRequest(t *testing.T) {
	loader := Object{
		"url":       "/search/{{ feed.params.query | url_path }}?keep=1#anchor",
		"query":     Object{"remove": "{{ feed.params.absent }}", "flag": false, "count": 0},
		"queryKeys": []any{"remove", "flag", "count"},
		"fetchOptions": Object{
			"method": "POST", "headers": Object{"X-Query": "{{ feed.params.query }}", "X-Count": "{{ feed.params.count }}"},
			"json": Object{
				"count": "{{ feed.params.count }}", "formatted": " {{ feed.params.count }} ",
				"array":  []any{"{{ false }}", "{{ feed.params.absent ?? null }}", "{{ feed.params.query | url_query }}"},
				"nested": "{{ feed.params.nested }}",
			},
		},
	}
	open, err := compileLoaderInput(loader, "https://example.com/base/", nil)
	if err != nil {
		t.Fatal(err)
	}
	values := Object{"query": "a/b c", "count": 0, "nested": Object{"text": "{{ feed.params.private }}"}}
	const wantURL = "https://example.com/search/a%2Fb%20c?keep=1&flag=false&count=0#anchor"
	body, url, err := open(t.Context(), values, requestpolicy.Standard(func(req *http.Request) (*http.Response, error) {
		if req.Method != "POST" || req.URL.String() != strings.TrimSuffix(wantURL, "#anchor") || req.Header.Get("Content-Type") != "application/json" || req.Header.Get("X-Query") != "a/b c" || req.Header.Get("X-Count") != "0" {
			t.Fatalf("Unexpected request: %v", req)
		}
		data, err := io.ReadAll(req.Body)
		want := Object{"count": 0, "formatted": " 0 ", "array": []any{false, nil, "a%2Fb%20c"}, "nested": values["nested"]}
		if err != nil || canonical(json.RawMessage(data)) != canonical(want) {
			t.Fatalf("JSON changed: %s, %v", data, err)
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader("result"))}, nil
	}), nil)
	if err != nil || string(body) != "result" || url != wantURL {
		t.Fatal(string(body), url, err)
	}
	delete(values, "nested")
	if _, _, err := open(t.Context(), values, nil, nil); err == nil || !strings.Contains(err.Error(), "json.nested: JSON request value is missing") {
		t.Fatal(err)
	}
}

func TestLoaderInputQuery(t *testing.T) {
	loader := Object{
		"url":       "/s?keep=1&%71=first&keep=2&q=second&empty&drop=1&drop=2&+=a%20b&&bad=%ff#frag?x",
		"query":     Object{"z": false, "drop": nil, "q": "{{ feed.params.q }}", "x+y": " ~*+&=%20中", "a": 0},
		"queryKeys": []any{"z", "drop", "q", "x+y", "a"},
	}
	render, err := compileLoaderURL(loader, "https://example.com", nil, "loader")
	if err != nil {
		t.Fatal(err)
	}
	for _, value := range []string{"new", "", "next"} {
		replacement := ""
		if value != "" {
			replacement = "&q=" + value
		}
		want := "https://example.com/s?keep=1" + replacement + "&keep=2&empty=&+=a+b&bad=%EF%BF%BD&z=false&x%2By=+%7E*%2B%26%3D%2520%E4%B8%AD&a=0#frag?x"
		got, err := render(Object{"feed": Object{"params": Object{"q": value}}})
		if err != nil || got != want {
			t.Fatal(got, err)
		}
	}
	got, _, err := staticLoaderRequest(Object{"url": "/s?x=1&x=2#frag", "query": Object{"x": ""}}, "https://example.com")
	if err != nil || got != "https://example.com/s#frag" {
		t.Fatal(got, err)
	}
}

func TestLoaderInputQueryLimits(t *testing.T) {
	query := Object{}
	for i := range 10001 {
		query[strconv.Itoa(i)] = "v"
	}
	if _, err := compileLoaderURL(Object{"url": "/", "query": query}, "https://example.com", nil, "loader"); err == nil {
		t.Fatal("Too many query keys accepted")
	}
	loader := Object{"url": "/?k=12", "query": Object{"a": "{{ feed.params.x }}", "b": "{{ feed.params.x }}"}}
	render, err := compileLoaderURL(loader, "https://example.com", nil, "loader")
	if err != nil {
		t.Fatal(err)
	}
	// k=12&a=...&b=... has ten fixed bytes before the two parameter values.
	if _, err := render(Object{"feed": Object{"params": Object{"x": strings.Repeat("x", 49995)}}}); err != nil {
		t.Fatal(err)
	}
	for _, x := range []string{strings.Repeat("x", 50000), strings.Repeat("+", 17000), strings.Repeat("x", 49996)} {
		if _, err := render(Object{"feed": Object{"params": Object{"x": x}}}); err == nil || !strings.Contains(err.Error(), "100000 bytes") {
			t.Fatal("Query budget ignored", err)
		}
	}
}

func TestLoaderStaticRequest(t *testing.T) {
	for _, test := range []struct {
		url   string
		value any
		want  string
	}{
		{"/feed ", 1, "https://example.com/feed%20?page=1"},
		{"/feed ", "{{ feed.params.id }}", ""},
		{"/feed", "{{ feed.params.id }}", "https://example.com/feed"},
		{"/{{ feed.params.id }}", 1, ""},
	} {
		url, method, err := staticLoaderRequest(Object{"url": test.url, "query": Object{"page": test.value}}, "https://example.com/")
		if err != nil || url != test.want || test.want != "" && method != "GET" {
			t.Fatal(test, url, method, err)
		}
	}
}

func TestLoaderInputRenderBudget(t *testing.T) {
	const part = "{{ feed.params.part }}"
	const missing = "{{ feed.params.missing }}"
	for _, test := range []struct {
		name, key       string
		template, value any
		want            string
	}{
		// The last element would fail with a missing-value error if all
		// templates were rendered before the aggregate budget was checked.
		{"strings", "json", []any{"a" + part, "b" + part, missing}, strings.Repeat("x", 50000), "100000 characters"},
		{"objects", "json", []any{part, part, missing}, Object{"x": strings.Repeat("x", 50000)}, "100000 characters"},
		{"nodes", "json", []any{part, part, missing}, make([]any, 5000), "value limits"},
		{"headers", "headers", Object{"X-A": part, "X-B": part}, strings.Repeat("x", 50000), "100000 bytes"},
	} {
		t.Run(test.name, func(t *testing.T) {
			loader := Object{"url": "https://example.com", "fetchOptions": Object{"method": "POST", test.key: test.template}}
			open, err := compileLoaderInput(loader, "", nil)
			if err != nil {
				t.Fatal(err)
			}
			if _, _, err := open(t.Context(), Object{"part": test.value}, nil, nil); err == nil || !strings.Contains(err.Error(), test.want) {
				t.Fatalf("Expected %s before dispatch, got %v", test.want, err)
			}
		})
	}
}

func TestLoaderInputBoundaries(t *testing.T) {
	for _, loader := range []Object{
		{"url": "{{ feed.paramLabels.label }}"},
		{"url": "{{ feed.params.missing }}"},
		{"url": "/", "fetchOptions": Object{"json": make([]any, 10001)}},
		{"exec": []any{"gh", "{{ item.name }}"}},
	} {
		if _, err := compileLoaderInput(loader, "", Object{}); err == nil {
			t.Fatalf("Invalid template accepted: %v", loader["url"])
		}
	}
	for _, options := range []Object{
		{"headers": Object{"x-example": "a\rb"}},
		{"method": "GET", "body": "bad"},
		{"method": "POST", "json": []any{strings.Repeat("x", 100000)}},
	} {
		if _, err := fetchLoaderInput(t.Context(), "https://example.com", options, nil); err == nil {
			t.Fatal("Invalid input reached the network")
		}
	}
	render, err := compileLoaderTemplate("<b>{{ item.x }}</b>", nil, "title", "jsonField", true)
	if err != nil {
		t.Fatal(err)
	}
	if result, err := render(Object{"item": Object{"x": "<&\"'中"}}); err != nil || result != "<b>&lt;&amp;&quot;&apos;&#20013;</b>" {
		t.Fatal(result, err)
	}
	if _, err := compileLoaderTemplate("<b>{{ item.x }}</b>", nil, "title", "field", true); err == nil {
		t.Fatal("Template cache ignored the allowed paths")
	}
}

type loaderTestBody struct {
	io.Reader
	closed bool
}

func (b *loaderTestBody) Close() error { b.closed = true; return nil }

func TestLoaderHTTPRetry(t *testing.T) {
	for _, test := range []struct {
		method           string
		status, attempts int
	}{
		{"GET", 429, 2}, {"GET", 503, 2}, {"GET", 403, 1}, {"POST", 503, 1},
	} {
		attempts := 0
		var last *loaderTestBody
		_, err := fetchLoaderInput(t.Context(), "https://example.com", Object{"method": test.method}, requestpolicy.Standard(func(req *http.Request) (*http.Response, error) {
			if last != nil && !last.closed {
				t.Fatal("Retried before releasing response")
			}
			attempts++
			last = &loaderTestBody{Reader: strings.NewReader("error")}
			return &http.Response{StatusCode: test.status, Header: http.Header{"Retry-After": {"0"}}, Body: last}, nil
		}))
		if err == nil || errorValue(err).Code != "HTTP_ERROR" || attempts != test.attempts || !last.closed {
			t.Fatal(test, attempts, err)
		}
	}
}

func TestLoaderHTTPCancellationAndPolicy(t *testing.T) {
	attempts := 0
	_, err := fetchLoaderInput(t.Context(), "https://example.com", Object{"timeout": 10}, requestpolicy.Standard(func(req *http.Request) (*http.Response, error) {
		attempts++
		<-req.Context().Done()
		return nil, req.Context().Err()
	}))
	if attempts != 1 || !errors.Is(err, context.DeadlineExceeded) {
		t.Fatal(attempts, err)
	}
	attempts = 0
	_, err = fetchLoaderInput(t.Context(), "https://example.com", nil, requestpolicy.Standard(func(req *http.Request) (*http.Response, error) {
		attempts++
		return nil, invalid("Denied by network rules")
	}))
	if attempts != 1 || err == nil || errorValue(err).Code != "INVALID_PARAMS" {
		t.Fatal(attempts, err)
	}
}

func TestLoaderInputExec(t *testing.T) {
	command := loaderTestCommand(t)
	args := []any{"-test.run=^TestLoaderCommandHelper$", "--", "html"}
	cmds := &loaderCommands{rules: []any{Object{"command": command, "args": args}}}
	open, err := compileLoaderInput(Object{"exec": []any{command, args[0], args[1], "{{ feed.params.mode }}"}}, "", Object{"mode": Object{"type": "text"}})
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := open(t.Context(), Object{"mode": "html --other"}, nil, cmds); err == nil || errorValue(err).Code != "FORBIDDEN" {
		t.Fatal(err)
	}
	body, url, err := open(t.Context(), Object{"mode": "html"}, nil, cmds)
	if err != nil || url != "" || !strings.Contains(string(body), "Caf\xe9") {
		t.Fatal(body, url, err)
	}
}

func TestLoaderInputResponseDecoding(t *testing.T) {
	var compressed bytes.Buffer
	gz := gzip.NewWriter(&compressed)
	if _, err := gz.Write([]byte("decoded")); err != nil {
		t.Fatal(err)
	}
	if err := gz.Close(); err != nil {
		t.Fatal(err)
	}
	for _, browser := range []bool{false, true} {
		body, err := fetchLoaderInput(t.Context(), "https://example.test", nil, requestpolicy.Standard(func(req *http.Request) (*http.Response, error) {
			bytes := compressed.Bytes()
			if browser {
				bytes = []byte("decoded")
			}
			response := testHTTPResponse(req.URL.String(), 200, bytes)
			response.Header.Set("Content-Encoding", "gzip")
			response.Uncompressed = browser
			return response, nil
		}))
		if err != nil || string(body) != "decoded" {
			t.Fatal(browser, err, string(body))
		}
	}
}
