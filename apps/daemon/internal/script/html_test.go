package script

import (
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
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
			code := "const {parseHtml}=await import('@newsnext/sdk/source/html');const $=parseHtml(" + string(input) + ");" + fixture.Script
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

func TestEmbeddedJSONUsesNativeHTML(t *testing.T) {
	resources, _ := filepath.Abs("../../dist")
	engine := New(resources)
	defer engine.Close()
	for _, selector := range []string{"script#data", "script:first"} {
		body := `<script id="data">{"rows":[{"title":"Post","url":"https://example.test/post"}]}</script>`
		source := Object{"title": "Example", "color": "blue", "feeds": []any{Object{"id": "feed", "loader": Object{
			"type": "json", "url": "https://example.test/feed", "embeddedJson": Object{"select": selector}, "items": "rows", "fields": Object{"title": "title", "url": "url"},
		}}}}
		_, err := engine.Run(t.Context(), "load", Object{"sourceId": "example", "feedKey": "feed", "source": source}, t.TempDir(), Host{Fetch: func(request *http.Request) (*http.Response, error) {
			return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": []string{"text/html"}}, Body: io.NopCloser(strings.NewReader(body)), ContentLength: int64(len(body)), Request: request}, nil
		}}, nil)
		if err != nil {
			t.Fatal(err)
		}

	}
}

func TestSourceHTMLAPIs(t *testing.T) {
	resources, _ := filepath.Abs("../../dist")
	engine := New(resources)
	defer engine.Close()
	code := `let calls=0;const native=__newsnextProcessing.stripHtml;__newsnextProcessing.stripHtml=value=>{calls++;return native(value)};const {parseHtml,fieldTransforms}=await import('@newsnext/sdk/source');const $=parseHtml('<section><a href="/one">One</a><a href="/two">Two</a></section>');const extracted=__newsnextProcessing.extractHtml('<article><h2>Title</h2></article>',{items:'article',fields:{title:{select:'h2'}}});return {title:$('a').map((_,node)=>$(node).text()).get(),url:$('section').find('a').eq(1).attr('href'),stripped:fieldTransforms.strip_html('<p>Hello</p><script>bad()</script> &amp; text'),markdown:__newsnextProcessing.htmlToMarkdown('<p><a href="/story">Read</a></p>','https://example.com/feed'),extracted,calls};`
	output, err := engine.Run(t.Context(), "execute", Object{"kind": "eval", "script": code}, t.TempDir(), Host{}, nil)
	if err != nil {
		t.Fatal(err)
	}
	var packet struct {
		Result struct {
			Title                   []string
			URL, Stripped, Markdown string
			Extracted               struct{ Items []map[string]string }
			Calls                   int
		}
	}
	if err := json.Unmarshal(output.Value, &packet); err != nil {
		t.Fatal(err)
	}
	result := packet.Result
	if len(result.Title) != 2 || result.Title[0] != "One" || result.Title[1] != "Two" || result.URL != "/two" || result.Stripped != "Hello &amp; text" || result.Markdown != "[Read](https://example.com/story)" || result.Calls != 1 || len(result.Extracted.Items) != 1 || result.Extracted.Items[0]["title"] != "Title" {
		t.Fatalf("Source API changed: %s", output.Value)
	}
}

func TestBuiltinSourceAPIsAndIsolation(t *testing.T) {
	resources, _ := filepath.Abs("../../dist")
	engine := New(resources)
	defer engine.Close()
	code := `
const source=await import('@newsnext/sdk/source');
const transforms=await import('@newsnext/sdk/source/transforms');
const html=await import('@newsnext/sdk/source/html');
const strip=source.fieldTransforms.strip_html;
const first=html.parseHtml('<p>First</p>'),second=html.parseHtml('<p>Second</p>');
let rejected=false;try{second(first('p'))}catch(error){rejected=error.message.includes('different document')}
if(!rejected)throw new Error('Cross-document HTML node accepted');
let calls=0;const native=__newsnextProcessing.stripHtml;
__newsnextProcessing.stripHtml=value=>{calls++;return native(value)};
const result={sameTransforms:source.fieldTransforms===transforms.fieldTransforms,sameParser:source.parseHtml===html.parseHtml,stable:strip===transforms.fieldTransforms.strip_html,value:strip('<p>Text</p>'),calls};
source.fieldTransforms.lowercase=()=> 'changed';return result;`
	output, err := engine.Run(t.Context(), "execute", Object{"kind": "eval", "script": code}, t.TempDir(), Host{}, nil)
	if err != nil {
		t.Fatal(err)
	}
	var packet struct {
		Result struct {
			SameTransforms, SameParser, Stable bool
			Value                              string
			Calls                              int
		}
	}
	if err := json.Unmarshal(output.Value, &packet); err != nil {
		t.Fatal(err)
	}
	result := packet.Result
	if !result.SameTransforms || !result.SameParser || !result.Stable || result.Value != "Text" || result.Calls != 1 {
		t.Fatalf("Built-in Source API changed: %s", output.Value)
	}
	output, err = engine.Run(t.Context(), "execute", Object{"kind": "eval", "script": `const {fieldTransforms}=await import('@newsnext/sdk/source');return fieldTransforms.lowercase('TEXT')`}, t.TempDir(), Host{}, nil)
	if err != nil || string(output.Value) != `{"hasResult":true,"result":"text"}` {
		t.Fatalf("SDK state crossed executions: %s,%v", output.Value, err)
	}
}
