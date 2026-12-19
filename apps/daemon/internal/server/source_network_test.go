package server

import (
	"strings"
	"testing"
)

func TestSourceNetworkRoutes(t *testing.T) {
	valid := []feedNetworkRule{
		{Host: "*.example.test", PathPrefix: "/items"},
		{Host: "example.test:8443", Transport: networkExtensionFetch, Credentials: "include", Context: "https://example.test/page"},
		{Host: "[::1]:8080", Scheme: "http"},
		{Host: "example.test", Transport: networkExtensionRender},
	}
	if err := validateRequestRoutes("network", valid); err != nil {
		t.Fatal(err)
	}
	for _, test := range []struct {
		rule feedNetworkRule
		want string
	}{
		{feedNetworkRule{Host: "*.test"}, "DNS domain"},
		{feedNetworkRule{Host: "*.example.test", Scheme: "http"}, "default HTTPS port"},
		{feedNetworkRule{Host: "*.example.test:8443"}, "default HTTPS port"},
		{feedNetworkRule{Host: ".example.test"}, "canonical host"},
		{feedNetworkRule{Host: "api.*.test"}, "canonical host"},
		{feedNetworkRule{Host: "EXAMPLE.test"}, "canonical host"},
		{feedNetworkRule{Host: "example.test:443"}, "canonical host"},
		{feedNetworkRule{Host: "example.test", Path: "/", PathPrefix: "/items"}, "choose one"},
		{feedNetworkRule{Host: "example.test", PathPrefix: "/items/../more"}, "normalized literal path"},
		{feedNetworkRule{Host: "example.test", Path: "/items/%2f"}, "normalized literal path"},
		{feedNetworkRule{Host: "example.test", Transport: networkExtensionRender, Methods: []string{"POST"}}, "requires GET"},
		{feedNetworkRule{Host: "example.test", Transport: networkExtensionRender, Scheme: "http"}, "exact HTTPS host"},
		{feedNetworkRule{Host: "*.example.test", Transport: networkExtensionRender}, "exact HTTPS host"},
		{feedNetworkRule{Host: "*.example.test", Transport: networkExtensionFetch, Credentials: "include"}, "exact HTTPS host"},
		{feedNetworkRule{Host: "example.test", Credentials: "include"}, "requires extension.fetch"},
		{feedNetworkRule{Host: "example.test", Context: "https://page.test"}, "requires extension.fetch"},
		{feedNetworkRule{Host: "example.test", Transport: networkExtensionFetch, Context: "file:///tmp/test"}, "HTTP(S) URL"},
		{feedNetworkRule{Host: "example.test", Transport: networkExtensionFetch, Context: "https://user:pass@page.test"}, "without embedded credentials"},
	} {
		if err := validateRequestRoutes("network", []feedNetworkRule{test.rule}); err == nil || !strings.Contains(err.Error(), test.want) {
			t.Errorf("%+v: expected %s, got %v", test.rule, test.want, err)
		}
	}
	for _, rules := range [][]feedNetworkRule{
		{{Host: "example.test"}, {Host: "example.test", Scheme: "https", Methods: []string{"GET"}}},
		{{Host: "example.test", Methods: []string{"POST", "GET"}}, {Host: "example.test", Methods: []string{"GET", "POST"}}},
	} {
		before := canonical(rules)
		if err := validateRequestRoutes("network", rules); err == nil || !strings.Contains(err.Error(), "duplicate request selector") || canonical(rules) != before {
			t.Fatal(rules, err)
		}
	}
}

func TestSourceNetworkImagesAndCredentials(t *testing.T) {
	secret := Object{"key": "token", "type": "localStorage", "origin": "https://page.test", "cache": false, "refreshWhen": 401}
	images := Object{"host": "*.images.test", "headers": Object{"Referer": "https://page.test/"}}
	rule := Object{"host": "api.test", "transport": networkExtensionFetch, "context": "https://page.test/account"}
	feed := Object{"network": []any{rule}, "imageProxy": []any{images}, "secrets": []any{secret}}
	if _, _, err := decodeSourceNetwork(feed); err != nil {
		t.Fatal(err)
	}
	for _, headers := range []Object{
		{"Cookie": "value"}, {"Authorization": "value"}, {"proxy-authorization": "value"}, {"X-NewsNext-Error": "value"}, {"sec-fetch-site": "value"},
		{"Bad name": "value"}, {"X-Name": "line\nfeed"}, {"X-Name": "a", "x-name": "b"},
	} {
		images["headers"] = headers
		if _, _, err := decodeSourceNetwork(feed); err == nil || !strings.Contains(err.Error(), "invalid or duplicate header") {
			t.Fatal(headers, err)
		}
	}
	delete(feed, "imageProxy")
	secret["cache"] = true
	if _, _, err := decodeSourceNetwork(feed); err == nil || !strings.Contains(err.Error(), "cache: false") {
		t.Fatal(err)
	}
	secret["cache"] = false
	rule["context"] = "https://other.test/"
	if _, _, err := decodeSourceNetwork(feed); err == nil || !strings.Contains(err.Error(), "same-origin") {
		t.Fatal(err)
	}
	feed["network"] = []any{Object{"host": "api.test"}}
	if _, _, err := decodeSourceNetwork(feed); err == nil || !strings.Contains(err.Error(), "extension network rule") {
		t.Fatal(err)
	}
}
