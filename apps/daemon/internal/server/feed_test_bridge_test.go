package server

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"strings"
	"testing"

	"newsnext/server/internal/htmlprocessing"
)

// TypeScript tests use the same terminal Go processors as a completed VM execution.
func TestFeedRuntimeBridge(t *testing.T) {
	if os.Getenv("NEWSNEXT_FEED_TEST_BRIDGE") != "1" {
		t.Skip("TypeScript integration harness only")
	}
	var request struct {
		Method string `json:"method"`
		Token  string `json:"token"`
		Args   []any  `json:"args"`
	}
	if err := json.NewDecoder(os.Stdin).Decode(&request); err != nil {
		t.Fatal(err)
	}
	var decode func(any) any
	decode = func(value any) any {
		if value, ok := value.(string); ok && strings.HasPrefix(value, request.Token) {
			switch strings.TrimPrefix(value, request.Token) {
			case "undefined":
				return nil
			case "NaN":
				return math.NaN()
			case "Infinity":
				return math.Inf(1)
			case "-Infinity":
				return math.Inf(-1)
			case "function":
				return func() {}
			}
		}
		switch value := value.(type) {
		case []any:
			for index, child := range value {
				value[index] = decode(child)
			}
		case map[string]any:
			for key, child := range value {
				value[key] = decode(child)
			}
		}
		return value
	}
	ctx := context.Background()
	var result any
	var err error
	switch request.Method {
	case "htmlToMarkdown":
		var baseURL *string
		if len(request.Args) > 1 {
			if value, ok := decode(request.Args[1]).(string); ok {
				baseURL = &value
			}
		}
		result, err = htmlprocessing.Markdown(ctx, text(request.Args[0]), baseURL)
	case "stripHtml":
		result, err = htmlprocessing.Strip(ctx, text(request.Args[0]))
	case "extractHtml":
		var options htmlprocessing.Extraction
		if err := json.Unmarshal(raw(decode(request.Args[1])), &options); err != nil {
			t.Fatal(err)
		}
		result, err = htmlprocessing.Extract(ctx, text(request.Args[0]), options)

	case "normalizeOutput":
		if value, ok := request.Args[0].(map[string]any); ok && value["metadata"] == request.Token+"undefined" {
			delete(value, "metadata")
		}
		value := decode(request.Args[0])
		var baseURL *string
		if len(request.Args) > 1 {
			if value, ok := decode(request.Args[1]).(string); ok {
				baseURL = &value
			}
		}
		result, err = normalizeFeedOutput(ctx, value, baseURL)
	case "parseRss":
		var data []byte
		switch value := request.Args[0].(type) {
		case string:
			data = []byte(value)
		case []any:
			for _, value := range value {
				data = append(data, byte(number(value)))
			}
		default:
			t.Fatal("Expected RSS bytes")
		}
		result, err = parseRSS(ctx, data)
	default:
		t.Fatal("Unknown Feed processor")
	}
	response := Object{"result": result}
	if err != nil {
		response = Object{"error": err.Error()}
	}
	fmt.Printf("newsnext-feed:%s\n", raw(response))
}
