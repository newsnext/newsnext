package server

import (
	"context"
	"fmt"
	"math"
	"os"
	"strings"
	"testing"

	"github.com/MoeForge/moego/base64"
	"github.com/MoeForge/moego/json"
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
	case "inspectFeed":
		input := object(request.Args[0])
		result, err = inspectFeedDefinition(text(input["sourceId"]), text(input["feedId"]), raw(input["source"]))
	case "radar", "radarPlan":
		matcher := radarMatcher{}
		for _, feed := range array(request.Args[0]) {
			// Discovery keeps valid rules even when strict Source validation would fail.
			rules, _ := compileRadarRules(ctx, object(feed))
			matcher.add(rules)
		}
		input := object(request.Args[1])
		if request.Method == "radarPlan" {
			result, err = matcher.plan(ctx, input)
		} else {
			result, err = matcher.suggestions(ctx, input)
		}
	case "compileSource", "parseLoader":
		source := &Source{ID: text(request.Args[0])}
		if err = source.compile(ctx, []byte(text(request.Args[1]))); err != nil {
			break
		}
		if request.Method == "compileSource" {
			if err = source.validateRadar(ctx); err != nil {
				break
			}
			feeds := Object{}
			for id, plan := range source.Feeds {
				feeds[id] = Object{"descriptor": plan.descriptor, "module": plan.module, "exportName": plan.exportName, "custom": plan.parse == nil}
			}
			result = feeds
			break
		}
		plan := source.Feeds[text(request.Args[2])]
		var body []byte
		body, err = base64.StdEncoding.DecodeString(text(request.Args[3]))
		if err == nil {
			result, err = plan.parse(ctx, body, text(request.Args[4]), object(request.Args[5]))
		}
		if err == nil {
			err = prepareLoaderHTML(ctx, result, plan.baseURL)
		}
	case "htmlToMarkdown":
		var baseURL *string
		if len(request.Args) > 1 {
			if address, ok := decode(request.Args[1]).(string); ok {
				baseURL = &address
			}
		}
		result, err = htmlprocessing.Markdown(ctx, text(request.Args[0]), baseURL)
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
		if err = prepareLoaderHTML(ctx, value, ""); err == nil {
			result, err = normalizeFeedOutput(ctx, value)
		}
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
