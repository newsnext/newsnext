package script

import (
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"github.com/MoeForge/moego/json"
)

func TestSharedSDKHTMLContract(t *testing.T) {
	data, err := os.ReadFile("../../../../packages/sdk/test/html-cases.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct {
		Name, HTML, Script string
		Expected           any
	}
	if err := json.Unmarshal(data, &cases); err != nil {
		t.Fatal(err)
	}
	resources, _ := filepath.Abs("../../dist")
	engine := New(resources)
	defer engine.Close()
	for _, fixture := range cases {
		t.Run(fixture.Name, func(t *testing.T) {
			input, _ := json.Marshal(fixture.HTML)
			code := "const {parseHtml}=await import('@newsnext/sdk/source');const $=parseHtml(" + string(input) + ");" + fixture.Script
			output, err := engine.Run(t.Context(), "execute", Object{"kind": "eval", "script": code}, t.TempDir(), Host{}, nil)
			if err != nil {
				t.Fatal(err)
			}
			var packet struct{ Result any }
			if err := json.Unmarshal(output.Value, &packet); err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(packet.Result, fixture.Expected) {
				t.Fatalf("Native HTML result differs\n got: %#v\nwant: %#v", packet.Result, fixture.Expected)
			}
		})
	}
}

func TestSourceHTMLAPIs(t *testing.T) {
	resources, _ := filepath.Abs("../../dist")
	engine := New(resources)
	defer engine.Close()
	code := `
const {parseHtml, stripHtml, htmlToMarkdown} = await import('@newsnext/sdk/source')
let calls = 0
const native = __newsnextProcessing.stripHtml
__newsnextProcessing.stripHtml = value => { calls++; return native(value) }
const $ = parseHtml('<section><a href="/one">One</a><a href="/two">Two</a></section>')
return {
  title: $('a').map((_, node) => $(node).text()).get(),
  url: $('section').find('a').eq(1).attr('href'),
  stripped: stripHtml('<p>Hello</p><script>bad()</script> &amp; text'),
  markdown: htmlToMarkdown('<p><a href="/story">Read</a></p>'),
  calls
}`
	output, err := engine.Run(t.Context(), "execute", Object{"kind": "eval", "script": code}, t.TempDir(), Host{}, nil)
	if err != nil {
		t.Fatal(err)
	}
	var packet struct {
		Result struct {
			Title                   []string
			URL, Stripped, Markdown string
			Calls                   int
		}
	}
	if err := json.Unmarshal(output.Value, &packet); err != nil {
		t.Fatal(err)
	}
	result := packet.Result
	if len(result.Title) != 2 || result.Title[0] != "One" || result.Title[1] != "Two" || result.URL != "/two" || result.Stripped != "Hello &amp; text" || result.Markdown != "[Read](/story)" || result.Calls != 1 {
		t.Fatalf("Source API changed: %s", output.Value)
	}
}

func TestBuiltinSourceAPIsAndIsolation(t *testing.T) {
	resources, _ := filepath.Abs("../../dist")
	engine := New(resources)
	defer engine.Close()
	code := `
const {parseHtml, stripHtml} = await import('@newsnext/sdk/source')
const again = await import('@newsnext/sdk/source')
if (again.parseHtml !== parseHtml || again.stripHtml !== stripHtml) throw new Error('Unstable SDK exports')
const first = parseHtml('<p>First</p>')
const second = parseHtml('<p>Second</p>')
let rejected = false
try { second(first('p')) } catch (error) { rejected = error.message.includes('different document') }
if (!rejected) throw new Error('Cross-document HTML node accepted')
stripHtml.marker = 'changed'
__newsnextProcessing.stripHtml = () => 'changed'
if (stripHtml('<p>Text</p>') !== 'changed') throw new Error('Expected execution-local host')
`
	_, err := engine.Run(t.Context(), "execute", Object{"kind": "eval", "script": code}, t.TempDir(), Host{}, nil)
	if err != nil {
		t.Fatal(err)
	}
	output, err := engine.Run(t.Context(), "execute", Object{"kind": "eval", "script": `
const {stripHtml} = await import('@newsnext/sdk/source')
if (stripHtml.marker !== undefined) throw new Error('SDK function state crossed executions')
return stripHtml('<p>text</p>')
`}, t.TempDir(), Host{}, nil)
	if err != nil || string(output.Value) != `{"hasResult":true,"result":"text"}` {
		t.Fatalf("SDK state crossed executions: %s,%v", output.Value, err)
	}
}
