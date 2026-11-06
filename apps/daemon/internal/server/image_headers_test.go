package server

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"
)

func TestImageRules(t *testing.T) {
	rule := Object{
		"action":    Object{"type": "modifyHeaders", "requestHeaders": []any{Object{"header": "User-Agent", "operation": "set", "value": "ImageClient"}}},
		"condition": Object{"requestDomains": []string{"image.example.test"}, "resourceTypes": []string{"image", "xmlhttprequest"}},
	}
	for _, test := range []struct {
		host string
		want string
	}{
		{"image.example.test", "ImageClient"},
		{"cdn.image.example.test", "ImageClient"},
		{"image.example.test.evil.test", ""},
		{"unrelated.test", ""},
	} {
		t.Run(test.host, func(t *testing.T) {
			address, _ := url.Parse("https://" + test.host + "/a.png")
			if got := imageHeaders(address, []Object{rule, rule}).Get("User-Agent"); got != test.want {
				t.Fatalf("User-Agent: %q != %q", got, test.want)
			}
		})
	}
	address, _ := url.Parse("https://image.example.test/a.png")
	for _, constraint := range []Object{
		{"excludedRequestDomains": []string{"example.test"}},
		{"excludedResourceTypes": []string{"image"}},
		{"resourceTypes": []string{"xmlhttprequest"}},
		{"urlFilter": "/only-this-path"},
		{"initiatorDomains": []string{"extension-id"}},
		{"tabIds": []int{1}},
	} {
		condition := clone(object(rule["condition"]))
		for key, value := range constraint {
			condition[key] = value
		}
		if len(imageHeaders(address, []Object{{"action": rule["action"], "condition": condition}})) != 0 {
			t.Fatalf("Broadened image rule: %s", raw(constraint))
		}
	}
	high := Object{"priority": 2, "condition": rule["condition"], "action": Object{"type": "modifyHeaders", "requestHeaders": []any{
		Object{"header": "User-Agent", "operation": "set", "value": "Preferred"},
		Object{"header": "Referer", "operation": "remove"},
		Object{"header": "Accept", "operation": "append", "value": "image/*"},
	}}}
	low := Object{"condition": rule["condition"], "action": Object{"type": "modifyHeaders", "requestHeaders": []any{
		Object{"header": "Referer", "operation": "set", "value": "https://example.test/"},
	}}}
	headers := imageHeaders(address, []Object{rule, high, high, low})
	if headers.Get("User-Agent") != "Preferred" || headers.Get("Referer") != "" || headers.Get("Accept") != "image/*" {
		t.Fatalf("Image rule priority or deduplication failed: %v", headers)
	}
}

func TestImageRejectsInvalidURLs(t *testing.T) {
	for _, address := range []string{"https://user:secret@image.example.test/a.png", "file:///tmp/a.png", "data:image/png;base64,AA=="} {
		err := (&Server{}).image(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/", nil), address)
		if err == nil || errorValue(err).Code != "INVALID_PARAMS" {
			t.Fatalf("Invalid image URL accepted: %q, %v", address, err)
		}
	}
}
