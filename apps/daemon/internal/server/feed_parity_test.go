package server

import (
	"context"
	"encoding/binary"
	"os"
	"testing"
	"unicode/utf16"

	"github.com/MoeForge/moego/json"
)

func TestFeedParity(t *testing.T) {
	body, err := os.ReadFile("testdata/feed.json")
	if err != nil {
		t.Fatal(err)
	}
	var fixtures []struct {
		Name      string          `json:"name"`
		Operation string          `json:"operation"`
		Input     Object          `json:"input"`
		Expected  json.RawMessage `json:"expected"`
		Error     string          `json:"error"`
		TypeError bool            `json:"typeError"`
	}
	if err := json.Unmarshal(body, &fixtures); err != nil {
		t.Fatal(err)
	}
	for _, fixture := range fixtures {
		t.Run(fixture.Name, func(t *testing.T) {
			t.Parallel()
			ctx := context.Background()
			input := fixture.Input
			before := canonical(input)
			defer func() {
				if canonical(input) != before {
					t.Fatal("Feed input was mutated")
				}
			}()
			var result any
			var err error
			switch fixture.Operation {
			case "request":
				loader := clone(object(input["config"]))
				loader["queryKeys"] = input["queryKeys"]
				render, compileErr := compileLoaderURL(loader, "", nil, "example:feed.loader")
				if compileErr != nil {
					err = compileErr
				} else {
					result, err = render(object(input["scope"]))
				}
			case "snippets":
				result = expandFeedConfig(object(input["feed"]), object(input["snippets"]), nil)
			case "params":
				result, err = normalizeFeedParams(ctx, object(input["feed"]), object(input["params"]))
			case "metadata":
				result, err = resolveFeedMetadata(ctx, object(input["feed"]), object(input["params"]))
			case "summary":
				var card Card
				if err := json.Unmarshal(raw(input["card"]), &card); err != nil {
					t.Fatal(err)
				}
				var snapshot *cardSnapshot
				if err := json.Unmarshal(raw(input["snapshot"]), &snapshot); err != nil {
					t.Fatal(err)
				}
				var definition Object
				if input["definition"] != nil {
					definition = object(input["definition"])
				}
				result, err = summarizeCard(ctx, text(object(input["card"])["cardId"]), card, definition, snapshot, int64(number(input["revision"])))
			case "result":
				var collected FeedResult
				if err := json.Unmarshal(raw(input["result"]), &collected); err != nil {
					t.Fatal(err)
				}
				result, err = resolveFeedResult(ctx, object(input["feed"]), object(input["params"]), collected)
			case "output":
				var output *normalizedFeedOutput
				output, err = normalizeFeedOutput(ctx, input["value"])
				result = output
				if err == nil {
					// Every normalized loader fixture must also satisfy the SDK wire contract.
					state := liveCardOutputFixture()
					entries := make([]FeedEntry, len(output.Items))
					for i, item := range output.Items {
						entries[i] = FeedEntry{Position: i + 1, Value: raw(item)}
					}
					object(state["content"])["items"] = entries
					if output.Metadata != nil {
						state["metadata"] = output.Metadata
					}
					if err := validateOutput("liveCard.readSnapshot", jsonValueForSchema(state)); err != nil {
						t.Fatalf("Normalized Feed output violates the shared contract: %v", err)
					}
				}
			case "rss":
				body := text(input["body"])
				data := []byte(body)
				switch input["encoding"] {
				case "latin1":
					data = nil
					for _, character := range body {
						data = append(data, byte(character))
					}
				case "utf16le":
					units := utf16.Encode([]rune(body))
					data = make([]byte, len(units)*2)
					for index, unit := range units {
						binary.LittleEndian.PutUint16(data[index*2:], unit)
					}
				}
				result, err = parseRSS(ctx, data)
			default:
				t.Fatalf("Unknown operation %q", fixture.Operation)
			}
			if fixture.Error != "" {
				if fixture.TypeError {
					if err == nil || errorValue(err).Code != "ACTION_EXECUTION_FAILED" {
						t.Fatalf("Invalid coercion was not rejected: %v", err)
					}
					return
				}
				if err == nil || err.Error() != fixture.Error {
					t.Fatalf("Error differs from TypeScript: got %v, want %s", err, fixture.Error)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if canonical(raw(result)) != canonical(fixture.Expected) {
				t.Fatalf("Result differs from TypeScript\ngot  %s\nwant %s", raw(result), fixture.Expected)
			}
		})
	}
}
