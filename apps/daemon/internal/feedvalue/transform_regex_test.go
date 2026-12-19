package feedvalue

import (
	"errors"
	"math"
	"strconv"
	"strings"
	"testing"
)

func TestRegexTransformsReuse(t *testing.T) {
	const pattern = "([a-z]+)([0-9]+)"
	extract, err := CompileTransforms(map[string]any{"op": "regex_extract", "pattern": pattern, "group": 2})
	if err != nil {
		t.Fatal(err)
	}
	replace, err := CompileTransforms(map[string]any{"op": "regex_replace", "pattern": pattern, "replacement": "$1"})
	if err != nil {
		t.Fatal(err)
	}
	check := func(input, wantGroup, wantReplaced string) {
		t.Helper()
		if got, err := extract(t.Context(), input, ""); err != nil || got != wantGroup {
			t.Fatalf("Extract %q: got %v, %v; want %q", input, got, err, wantGroup)
		}
		if got, err := replace(t.Context(), input, ""); err != nil || got != wantReplaced {
			t.Fatalf("Replace %q: got %v, %v; want %q", input, got, err, wantReplaced)
		}
	}
	check("ab12cd34", "12", "abcd")
	check("nomatch", "", "nomatch")
	// Existing plans must still work when the shared cache evicts expressions.
	for i := range 257 {
		if _, err := CompileRegex("item:(" + strconv.Itoa(i) + ")"); err != nil {
			t.Fatal(err)
		}
	}
	check("xy56zt78", "56", "xyzt")
}

func TestRegexTransformBounds(t *testing.T) {
	pattern := strings.Repeat("😀", 250)
	input := strings.Repeat("😀", 10000)
	for _, op := range []string{"regex_extract", "regex_replace"} {
		if _, err := CompileTransforms(map[string]any{"op": op, "pattern": pattern + "x"}); err == nil || !strings.Contains(err.Error(), "cannot exceed 500") {
			t.Fatalf("%s pattern limit: %v", op, err)
		}
		transform, err := CompileTransforms(map[string]any{"op": op, "pattern": pattern})
		if err != nil {
			t.Fatal(err)
		}
		if _, err := transform(t.Context(), input, ""); err != nil {
			t.Fatalf("%s rejected exactly 20000 UTF-16 code units: %v", op, err)
		}
		if _, err := transform(t.Context(), input+"x", ""); !errors.Is(err, ErrRegexInputLimit) {
			t.Fatalf("%s input limit: %v", op, err)
		}
	}
}

func TestRegexExtractGroup(t *testing.T) {
	for _, group := range []any{-1, 0.5, 100, math.NaN(), "1", true, nil} {
		extract, err := CompileTransforms(map[string]any{"op": "regex_extract", "pattern": "(x)", "group": group})
		if err != nil {
			t.Fatal(err)
		}
		if got, err := extract(t.Context(), "y", ""); err != nil || got != "" {
			t.Fatalf("No match with group %v: got %v, %v", group, got, err)
		}
		if _, err := extract(t.Context(), "x", ""); err == nil || !strings.Contains(err.Error(), "group must be an integer from 0 through 99") {
			t.Fatalf("Invalid group %v: %v", group, err)
		}
	}
}
