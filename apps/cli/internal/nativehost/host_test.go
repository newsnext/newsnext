package nativehost

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"strings"
	"testing"

	"github.com/MoeForge/moego/json"
	"newsnext/cli/internal/contracts"
	"newsnext/cli/internal/ipc"
)

func TestNativeHelloValidation(t *testing.T) {
	for _, input := range []string{`{}`, fmt.Sprintf(`{"type":"hello","protocolVersion":%d,"browser":{"id":"","browser":"Test","extensionVersion":"1"}}`, contracts.Data.ProtocolVersion), fmt.Sprintf(`{"type":"hello","protocolVersion":%d,"browser":{"id":"one","browser":"Test","extensionVersion":"1","extra":1}}`, contracts.Data.ProtocolVersion), fmt.Sprintf(`{"type":"hello","protocolVersion":%d.5,"browser":{"id":"one","browser":"Test","extensionVersion":"1"}}`, contracts.Data.ProtocolVersion)} {
		if _, err := parseHello([]byte(input)); err == nil {
			t.Errorf("accepted invalid hello: %s", input)
		}
	}
	value, err := parseHello([]byte(fmt.Sprintf(`{"type":"hello","protocolVersion":%d,"browser":{"id":"one","browser":"Test","extensionVersion":"1"}}`, contracts.Data.ProtocolVersion)))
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
		{map[string]any{"type": "hello", "protocolVersion": contracts.Data.ProtocolVersion + 1, "browser": map[string]any{"id": "one", "browser": "Test", "extensionVersion": "1"}}, "PROTOCOL_INCOMPATIBLE"},
	} {
		var input, output bytes.Buffer
		if err := Write(&input, example.hello); err != nil {
			t.Fatal(err)
		}
		if err := Run(context.Background(), "", &input, &output); err != nil {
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
	if err := Run(context.Background(), "", &input, writer); !errors.Is(err, io.ErrClosedPipe) {
		t.Fatalf("expected output failure, got %v", err)
	}
}
