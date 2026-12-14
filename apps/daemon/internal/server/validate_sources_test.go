package server

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestValidateSourcesKeepsNetworkRulesLocalToFeed(t *testing.T) {
	root := t.TempDir()
	resources, _ := filepath.Abs("../../dist")
	write := func(name, route string, duplicate bool) {
		t.Helper()
		rule := fmt.Sprintf(`{"host":"*.example.test","pathPrefix":%q,"transport":"extension.background"}`, route)
		rules := rule
		if duplicate {
			rules += "," + rule
		}
		body := fmt.Sprintf(`{"title":"Images","color":"blue","feeds":[{"id":"feed","network":[%s],"loader":{"type":"rss","url":"https://example.test/feed/"}}]}`, rules)
		if err := os.WriteFile(filepath.Join(root, name+".json"), []byte(body), 0600); err != nil {
			t.Fatal(err)
		}
	}
	write("first", "/feed/", false)
	write("second", "/feed/", false)
	if sources, feeds, err := ValidateSources(context.Background(), root, resources); err != nil || sources != 2 || feeds != 2 {
		t.Fatal("Independent Feed rules conflicted", sources, feeds, err)
	}
	write("second", "/feed/", true)
	if _, _, err := ValidateSources(context.Background(), root, resources); err == nil || !strings.Contains(err.Error(), "duplicate request selector") {
		t.Fatal("Duplicate rules were accepted", err)
	}
}

func TestValidateSourceManifestChecksStaticRequests(t *testing.T) {
	root := t.TempDir()
	path := filepath.Join(root, "source.json")
	resources, _ := filepath.Abs("../../dist")
	if err := os.WriteFile(filepath.Join(root, "loaders.js"), []byte(`throw new Error("Do not evaluate this module")`), 0600); err != nil {
		t.Fatal(err)
	}
	for _, test := range []struct {
		name, route, request, extra, expected string
	}{
		{"static match", `{"host":"example.test","path":"/articles"}`, `"url":"/articles"`, "", ""},
		{"path mismatch", `{"host":"example.test","path":"/articles"}`, `"url":"/article?private=value"`, "", "has no network rule for GET https://example.test/article"},
		{"method mismatch", `{"host":"example.test","path":"/articles"}`, `"url":"/articles","fetchOptions":{"method":"post"}`, "", "has no network rule for POST https://example.test/articles"},
		{"static POST", `{"host":"example.test","path":"/articles","methods":["POST"]}`, `"url":"/articles","fetchOptions":{"method":"post"}`, "", ""},
		{"templated URL", `{"host":"example.test","path":"/articles"}`, `"url":"/{{ feed.params.route }}"`, `,"params":{"route":{"type":"text","title":"Route","default":"elsewhere"}}`, ""},
		{"custom request", `{"host":"example.test","path":"/articles"}`, `"url":"/article","request":"./loaders.js#request"`, "", ""},
		{"first matching rule", `{"host":"example.test"},{"host":"example.test","path":"/articles","transport":"extension.background"}`, `"url":"/articles"`, `,"secrets":[{"type":"cookie","key":"session","origin":"https://example.test","itemKey":"session"}]`, "requires an extension transport"},
	} {
		t.Run(test.name, func(t *testing.T) {
			body := fmt.Sprintf(`{"title":"Example","color":"blue","baseUrl":"https://example.test/","feeds":[{"id":"latest","network":[%s],"loader":{"type":"json",%s,"fields":{"title":"title","url":"url"}}%s}]}`, test.route, test.request, test.extra)
			if err := os.WriteFile(path, []byte(body), 0600); err != nil {
				t.Fatal(err)
			}
			sources, feeds, err := ValidateSources(context.Background(), path, resources)
			if test.expected == "" {
				if err != nil || sources != 1 || feeds != 1 {
					t.Fatal(sources, feeds, err)
				}
			} else if err == nil || !strings.Contains(err.Error(), filepath.Base(root)+":latest.loader.url") || !strings.Contains(err.Error(), test.expected) {
				t.Fatalf("Expected a diagnostic for the authored request containing %q, got %v", test.expected, err)
			}
		})
	}
}
