package script

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/MoeForge/moego/json"
	"github.com/MoeForge/moejs"

	"newsnext/server/internal/feedvalue"
	"newsnext/server/internal/htmlprocessing"
)

func TestNormalizeWhitespaceMatchesDeclarativeTransform(t *testing.T) {
	resources, err := filepath.Abs("../../dist")
	if err != nil {
		t.Fatal(err)
	}
	engine := New(resources)
	defer engine.Close()
	normalize, err := feedvalue.CompileTransforms("normalize_whitespace")
	if err != nil {
		t.Fatal(err)
	}
	var pairs [][2]string
	for _, input := range []string{
		" \ufeff one\u2028two\vthree  ", "a\u0085b", " \u00a0\t\n", "a\u3000b\u2005c",
		"😀 😁😃😁😌 😅", "中文  标题", "  <b>😀</b>\t   second\nline ",
	} {
		want, err := normalize(t.Context(), input, "")
		if err != nil {
			t.Fatal(err)
		}
		pairs = append(pairs, [2]string{input, want.(string)})
	}
	data, err := json.Marshal(pairs)
	if err != nil {
		t.Fatal(err)
	}
	code := `
const {normalizeWhitespace} = await import("@newsnext/sdk/source")
for (const [input, expected] of ` + string(data) + `) {
  const result = normalizeWhitespace(input)
  if (result !== expected) throw new Error("For " + input + " got " + result + ", expected " + expected)
}
const limit = 16 << 20
const large = "中".repeat(Math.floor(limit / 3)) + "x"
if (normalizeWhitespace(large) !== large) throw new Error("Long text was shortened")
try {
  normalizeWhitespace(large + "x")
  throw new Error("Oversized result accepted")
} catch (error) {
  if (!error.message.includes("16 MiB")) throw error
}`
	if _, err := engine.Run(t.Context(), "execute", Object{"kind": "eval", "script": code}, t.TempDir(), Host{}, nil); err != nil {
		t.Fatal(err)
	}
}

func TestStripHTMLHostRejectsOversizedInput(t *testing.T) {
	realm := moejs.NewRuntime(moejs.Options{}).Realm()
	args := []moejs.Value{moejs.String(strings.Repeat(" ", htmlprocessing.MaxBytes+1))}
	if _, err := stripHTMLHost(t.Context())(realm, moejs.Undefined(), args); err == nil {
		t.Fatal("Oversized HTML accepted")
	}
}

func TestTextAndDateHelpersInSourceAndWidget(t *testing.T) {
	resources, err := filepath.Abs("../../dist")
	if err != nil {
		t.Fatal(err)
	}
	engine := New(resources)
	defer engine.Close()
	directory := t.TempDir()
	module := filepath.Join(directory, "data.mjs")
	const code = `
import * as sdk from "@newsnext/sdk/source"
const {normalizeWhitespace, stripHtml, parseDate, parseRelativeDate, parseCompactNumber} = sdk

function check(actual, expected) {
  if (!Object.is(actual, expected)) throw new Error("Got " + actual + ", expected " + expected)
}
export function load() {
  check("fieldTransforms" in sdk, false)
  check("fieldTransform" in __newsnextProcessing, false)
  check("cleanText" in sdk, false)
  check("cleanText" in __newsnextProcessing, false)
  check("truncate" in sdk, false)
  check("truncate" in __newsnextProcessing, false)
  check("normalizeWhitespace" in __newsnextProcessing, false)
  for (const [value, expected] of [
    ["<b>Hello</b>\n world and more", "Hello world and more"], ["<script>x</script>visible", "visible"],
    ["<!-- comment -->Hello", "Hello"], ["<unclosed", "<unclosed"],
    ["<script>unclosed <b>text</b>", "unclosed text"], ["<STYLE>x</STYLE>", "x"], ["", ""], [null, ""],
  ]) check(normalizeWhitespace(stripHtml(value)), expected)

  check(normalizeWhitespace("\uFEFF one\u2028two\vthree  "), "one two three")
  check(normalizeWhitespace("  <b>Title</b>  "), "<b>Title</b>")
  check(normalizeWhitespace(null), "")
  check(normalizeWhitespace(undefined), "")
  check(normalizeWhitespace("a   b"), "a b")
  check(normalizeWhitespace("\ud800 a"), "\ufffd a")
  check(normalizeWhitespace(stripHtml("<p>  Hello  &amp; world </p>")), "Hello &amp; world")
  check(stripHtml("<p>  Hello  &amp; world </p>"), "  Hello  &amp; world ")
  for (const [input, expected] of [
    ["1.2万", 12000], ["3千", 3000], ["1.2亿", 120000000], ["1,234.5K", 1234500],
    [" 2.5 M ", 2500000], ["1\v万", 10000], ["0", 0], ["1.25", 1.25], [1e-10, 1e-10],
    ["12万观看", undefined], ["1.2.3万", undefined], ["1,23万", undefined], ["", undefined], [NaN, undefined],
  ]) check(parseCompactNumber(input), expected)
  check(parseDate("2026年01月02日", {format:"yyyy年MM月dd日", timezone:"Asia/Shanghai"}), Date.UTC(2026,0,1,16))
  check(parseDate("2026年01月02日", {format:"yyyy年MM月dd日", timezone:"UTC"}), Date.UTC(2026,0,2))
  check(parseDate("2026-01-02T12:00:00+08:00"), Date.UTC(2026,0,2,4))
  check(parseDate("2025-02-29"), undefined)
  check(parseRelativeDate("10分钟前", "UTC", new Date(600000)), 0)
  check(parseRelativeDate("2025-02-29"), undefined)
  return {items: [{title: "ok", url: "https://example.com/"}]}
}
`
	if err := os.WriteFile(module, []byte(code), 0600); err != nil {
		t.Fatal(err)
	}
	for _, method := range []string{"load", "loadWidget"} {
		t.Run(method, func(t *testing.T) {
			input := Object{"module": module, "exportName": "load", "params": Object{}, "context": Object{"widgetId": "test"}}
			if _, err := engine.Run(t.Context(), method, input, directory, Host{}, nil); err != nil {
				t.Fatal(err)
			}
		})
	}
}

func TestSourceHelpersUseOneScriptEntrypoint(t *testing.T) {
	loader := NewLoader(t.TempDir())
	for _, name := range []string{"transforms", "hash", "html"} {
		if _, err := loader.Resolve(nil, "@newsnext/sdk/source/"+name); err == nil || !strings.Contains(err.Error(), "not a public script entrypoint") {
			t.Fatalf("Unexpected Source subpath %q resolution: %v", name, err)
		}
	}
}
