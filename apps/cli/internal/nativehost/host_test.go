package nativehost

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"path/filepath"
	"strings"
	"testing"

	"github.com/MoeForge/moego/json"
	"newsnext/cli/internal/contracts"
	"newsnext/cli/internal/ipc"
	"newsnext/server/runtime/browser"
)

func TestNativeHelloValidation(t *testing.T) {
	for _, input := range []string{`{}`, fmt.Sprintf(`{"type":"hello","protocolVersion":%d,"browser":{"installationId":"","browser":"Test","extensionVersion":"1"}}`, contracts.Data.ProtocolVersion), fmt.Sprintf(`{"type":"hello","protocolVersion":%d,"browser":{"installationId":"one","browser":"Test","extensionVersion":"1","extra":1}}`, contracts.Data.ProtocolVersion), fmt.Sprintf(`{"type":"hello","protocolVersion":%d.5,"browser":{"installationId":"one","browser":"Test","extensionVersion":"1"}}`, contracts.Data.ProtocolVersion)} {
		if _, err := parseHello([]byte(input)); err == nil {
			t.Errorf("accepted invalid hello: %s", input)
		}
	}
	value, err := parseHello([]byte(fmt.Sprintf(`{"type":"hello","protocolVersion":%d,"browser":{"installationId":"one","browser":"Test","extensionVersion":"1"}}`, contracts.Data.ProtocolVersion)))
	if err != nil || *value.ProtocolVersion != contracts.Data.ProtocolVersion {
		t.Fatal(value, err)
	}
}
func TestNativeHandshakeFrameBounds(t *testing.T) {
	var output bytes.Buffer
	message := map[string]any{"type": "error", "message": "新闻🌍"}
	if err := Write(&output, message); err != nil {
		t.Fatal(err)
	}
	data, err := ipc.ReadFrame(&output, 1024*1024)
	if err != nil {
		t.Fatal(err)
	}
	var decoded map[string]any
	if json.Unmarshal(data, &decoded) != nil || decoded["message"] != "新闻🌍" {
		t.Fatal("Unicode changed")
	}
	if err := Write(&output, map[string]any{"message": strings.Repeat("x", 1024*1024)}); err == nil {
		t.Fatal("Large Native frame accepted")
	}
}

func TestRunReportsProtocolErrors(t *testing.T) {
	for _, example := range []struct {
		hello any
		code  string
	}{
		{map[string]any{}, "INVALID_PARAMS"},
		{map[string]any{"type": "hello", "protocolVersion": contracts.Data.ProtocolVersion + 1, "browser": map[string]any{"installationId": "one", "browser": "Test", "extensionVersion": "1"}}, "PROTOCOL_INCOMPATIBLE"},
	} {
		var input, output bytes.Buffer
		if err := Write(&input, example.hello); err != nil {
			t.Fatal(err)
		}
		if err := Run(context.Background(), "", "", &input, &output); err != nil {
			t.Fatal(err)
		}
		frame, err := ipc.ReadFrame(&output, 1024*1024)
		if err != nil {
			t.Fatal(err)
		}
		var response struct{ Type, Code string }
		if err := json.Unmarshal(frame, &response); err != nil {
			t.Fatal(err)
		}
		if response.Type != "error" || response.Code != example.code {
			t.Fatalf("unexpected protocol response: %s", frame)
		}
	}
}

func TestRunReturnsOutputFailure(t *testing.T) {
	var input bytes.Buffer
	if err := Write(&input, map[string]any{}); err != nil {
		t.Fatal(err)
	}
	reader, writer := io.Pipe()
	reader.Close()
	defer writer.Close()
	if err := Run(context.Background(), "", "", &input, writer); !errors.Is(err, io.ErrClosedPipe) {
		t.Fatalf("expected output failure, got %v", err)
	}
}

func TestChromiumBrowserDisplayName(t *testing.T) {
	for parent, want := range map[string]string{
		"Quark": "quark", "Arc": "arc", "Dia": "dia", "ego lite": "ego-lite",
		"Microsoft Edge": "edge", "msedge.exe": "edge", "chromium": "chromium",
		"Google Chrome": "chrome", "": "chrome", "other": "chrome",
		"/Applications/Brave Browser.app/Contents/MacOS/Brave Browser": "brave",
		"/opt/brave.com/brave/brave":                                   "brave", "brave.exe": "brave",
		"vivaldi-bin": "vivaldi", "Vivaldi.exe": "vivaldi", "opera.exe": "opera",
		filepath.Join("Opera GX", "123.4", "opera.exe"):           "opera-gx",
		"/Applications/Opera GX.app/Contents/MacOS/Opera":         "opera-gx",
		"/Applications/ChatGPT Atlas.app/Contents/MacOS/Chromium": "atlas",
		"Helium": "helium", "Comet": "comet", "Zen": "chrome",
	} {
		if got := browserName("chrome", parent, nil); got != want {
			t.Errorf("parent %q: got %q, want %q", parent, got, want)
		}
	}
}

func TestFirefoxBrowserDisplayName(t *testing.T) {
	for parent, want := range map[string]string{
		"/Applications/Zen.app/Contents/MacOS/zen": "zen", "zen.exe": "zen", "zen-bin": "zen",
		"/Applications/LibreWolf.app/Contents/MacOS/firefox": "librewolf", "floorp": "floorp",
		"firefox": "firefox", "other": "firefox", "Brave Browser": "firefox",
	} {
		if got := browserName("firefox", parent, nil); got != want {
			t.Errorf("parent %q: got %q, want %q", parent, got, want)
		}
	}
}

func TestCustomBrowserName(t *testing.T) {
	root := t.TempDir()
	chromium := filepath.Join(root, "A.app")
	firefox := filepath.Join(root, "fork", "firefox")
	custom := []browser.Browser{
		{ID: "Custom Chromium", App: chromium, Family: browser.Chromium},
		{ID: "Custom Firefox", App: firefox, Family: browser.Firefox},
	}
	for _, tc := range []struct{ reported, parent, want string }{
		{"chrome", chromium + "/Contents/MacOS/Google Chrome", "Custom Chromium"},
		{"chrome", filepath.Join(root, "other", "chrome"), "chrome"},
		{"firefox", firefox, "Custom Firefox"},
		{"firefox", filepath.Join(root, "other", "firefox"), "firefox"},
		{"chrome", firefox, "chrome"},
		{"chrome", filepath.Join(root, "Quark"), "quark"},
	} {
		if got := browserName(tc.reported, tc.parent, custom); got != tc.want {
			t.Errorf("browserName(%q,%q)=%q, want %q", tc.reported, tc.parent, got, tc.want)
		}
	}
}
