package htmlprocessing

import (
	"context"
	"errors"
	"reflect"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
)

func TestMarkdownSourceBodies(t *testing.T) {
	baseURL := "https://example.com/feed"
	for _, test := range []struct {
		name, html string
		contains   []string
		exact      string
	}{
		{"rich", `<h2>Title</h2><p>Hello <strong>world</strong> <a href="/story">read</a></p><img src="/image.png" alt="Image"><ul><li>One</li><li>Two</li></ul><pre><code class="language-js">const a = 1;</code></pre>`, []string{"## Title", "**world**", "[read](https://example.com/story)", "![Image](https://example.com/image.png)", "* One\n* Two", "```js\nconst a = 1;\n```"}, ""},
		{"gfm", `<p><del>Removed</del></p><ul><li><input type="checkbox" checked>Done</li><li><input type="checkbox">Pending</li></ul><table><tr><th>Title</th></tr><tr><td>A | B</td></tr></table>`, []string{"~~Removed~~", "[x] Done", "[ ] Pending", "| Title", `A \| B`}, ""},
		{"caption", `<table><caption>Caption</caption></table>`, nil, "Caption"},
		{"active", `<script>evil()</script><style>body{}</style><iframe src="https://example.com"></iframe><object>bad</object><template>hidden</template><p onclick="evil()">Safe <a href="javascript:evil()">link</a><img src="data:image/svg+xml,bad"></p>`, nil, "Safe link"},
		{"urls", `<a href="mailto:user@example.com">mail</a> <a href="tel:123">call</a> <a href="/新闻">news</a>`, []string{"[mail](mailto:user@example.com)", "[call](tel:123)", "https://example.com/%E6%96%B0%E9%97%BB"}, ""},
	} {
		t.Run(test.name, func(t *testing.T) {
			result, err := Markdown(t.Context(), test.html, &baseURL)
			if err != nil {
				t.Fatal(err)
			}
			if test.exact != "" && result != test.exact {
				t.Fatalf("Got %q, want %q", result, test.exact)
			}
			for _, expected := range test.contains {
				if !strings.Contains(result, expected) {
					t.Fatalf("Missing %q in %q", expected, result)
				}
			}
		})
	}
}

func TestStripRetainsTransformSemantics(t *testing.T) {
	for _, test := range []struct{ input, want string }{
		{`<p>A <strong>B</strong></p> &amp; C`, `A B &amp; C`},
		{`A<script>bad()</script><!-- hidden --><style>bad</style>B`, `AB`},
		{`A<unclosed`, `A<unclosed`},
		{`A<script>unclosed`, `Aunclosed`},
		{`<SCRIPT>Case sensitive</SCRIPT>`, `Case sensitive`},
		{"新闻🌍<br>text", "新闻🌍text"},
	} {
		actual, err := Strip(t.Context(), test.input)
		if err != nil || actual != test.want {
			t.Fatalf("Strip(%q)=%q,%v, want %q", test.input, actual, err, test.want)
		}
	}
}

func TestHTMLExtractionKeepsFieldAndTraversalOptions(t *testing.T) {
	input := `<header><h1>Feed</h1></header><section><p class="before">Before</p><article data-id="one"><h2> Title </h2><a href="/post">Link</a><div class="body">First<br>Second</div><b>A</b><b>B</b><span class="related"><a data-id="artist">Artist</a></span></article><p class="after">After</p></section>`
	options := Extraction{Items: "article", Fields: map[string]Field{
		"title":      {Select: []any{".missing", "h2"}},
		"url":        {Select: "a", Attr: "href"},
		"id":         {Attr: "data-id"},
		"feed":       {Select: "h1", Scope: "document"},
		"all":        {Select: "b", All: true, Separator: ","},
		"missing":    {Select: ".missing"},
		"missingAll": {Select: ".missing", All: true},
		"before":     {Traverse: map[string]any{"type": "previous", "selector": ".before"}},
		"after":      {Traverse: map[string]any{"type": "next", "selector": ".after"}},
		"parent":     {Select: ".before", Traverse: map[string]any{"type": "parent"}},
		"closest":    {Select: ".before", Traverse: map[string]any{"type": "closest", "selector": "section"}},
		"siblings":   {Traverse: map[string]any{"type": "siblings", "selector": "p"}, All: true, Separator: "|"},
		"body":       {Select: ".body", BrSeparator: stringPointer("\n")},
		"html":       {Select: "b", Content: "outerHtml"},
	}, Groups: map[string]Group{"related": {Items: ".related a", Fields: map[string]Field{"name": {}, "id": {Attr: "data-id"}}}}, Metadata: &Fields{Fields: map[string]Field{"title": {Select: "h1"}}}}
	result, err := Extract(t.Context(), input, options)
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Items) != 1 {
		t.Fatal(result)
	}
	want := map[string]any{"title": "Title", "url": "/post", "id": "one", "feed": "Feed", "all": "A,B", "missingAll": "", "before": "Before", "after": "After", "parent": "Before", "closest": "Before", "siblings": "Before|After", "body": "First\nSecond", "html": "<b>A</b>", "related": []any{map[string]any{"name": "Artist", "id": "artist"}}}
	if !reflect.DeepEqual(result.Items[0], want) || result.Metadata["title"] != "Feed" {
		t.Fatalf("Unexpected extraction: %#v", result)
	}
	if result, err := Extract(t.Context(), input, Extraction{Items: "article:first"}); err != nil || len(result.Items) != 1 {
		t.Fatalf("Positional selector failed: %#v, %v", result, err)
	}
}

func TestHTMLExtractionRelativeSelectorsWithSVGIcons(t *testing.T) {
	input := `<header><svg viewBox="0 0 1 1"><path d="M0 0"/></svg></header><main><article data-id="one"><h2><a href="/one"><svg><path/></svg>One</a></h2><p>Body</p><div><h2><a href="/nested">Nested</a></h2></div></article><article data-id="two"><h2><a href="/two">Two</a></h2><p>Other</p></article></main>`
	options := Extraction{Items: "main > article", Fields: map[string]Field{
		"title":    {Select: ">h2 a"},
		"url":      {Select: ">h2 a", Attr: "href"},
		"body":     {Select: ">p"},
		"fallback": {Select: []string{">.missing", ">h2 a"}},
		"all":      {Select: ">h2 a", All: true, Separator: "|"},
		"parent":   {Select: "article", Traverse: map[string]any{"type": "parent"}, All: true, Separator: "|", Attr: "data-id"},
		"siblings": {Select: ">h2 a", Traverse: map[string]any{"type": "siblings", "selector": "article"}, All: true, Separator: "|"},
	}}
	for range 10 {
		result, err := Extract(t.Context(), input, options)
		if err != nil {
			t.Fatal(err)
		}
		want := []map[string]any{
			{"title": "One", "url": "/one", "body": "Body", "fallback": "One", "all": "One", "parent": "one|two", "siblings": "Two"},
			{"title": "Two", "url": "/two", "body": "Other", "fallback": "Two", "all": "Two", "parent": "one|two", "siblings": "One"},
		}
		if !reflect.DeepEqual(result.Items, want) {
			t.Fatalf("Relative selector changed its context: %#v", result)
		}
	}
	for _, field := range []Field{{Select: "svg", Content: "outerHtml"}, {Select: "svg", Attr: "viewBox"}, {Select: ">html", Scope: "document"}, {Select: ">h2 a, p"}} {
		_, err := Extract(t.Context(), input, Extraction{Items: "main > article", Fields: map[string]Field{"field": field}})
		// The SVG fields select from document scope to include the header icon.
		if field.Select == "svg" {
			field.Scope = "document"
			_, err = Extract(t.Context(), input, Extraction{Items: "main > article", Fields: map[string]Field{"field": field}})
		}
		if err != nil {
			t.Fatalf("Native extraction failed for %#v: %v", field, err)
		}
	}
}

func TestHTMLProcessingBudgets(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	for _, run := range []func(context.Context, string) error{
		func(ctx context.Context, input string) error { _, err := Strip(ctx, input); return err },
		func(ctx context.Context, input string) error { _, err := Markdown(ctx, input, nil); return err },
		func(ctx context.Context, input string) error { _, err := Extract(ctx, input, Extraction{}); return err },
	} {
		if err := run(ctx, "<p>Text</p>"); !errors.Is(err, context.Canceled) {
			t.Fatalf("Cancellation lost: %v", err)
		}
		if err := run(t.Context(), strings.Repeat("x", MaxBytes+1)); err == nil {
			t.Fatal("Accepted oversized HTML")
		}
	}
	for _, input := range []string{strings.Repeat("<div>", 257) + strings.Repeat("</div>", 257), strings.Repeat("<i/>", 100001)} {
		if _, err := Extract(t.Context(), input, Extraction{}); err == nil {
			t.Fatal("Accepted oversized HTML tree")
		}
	}
	input := `<article>` + strings.Repeat(`<i>Value</i>`, 2001) + `</article>`
	result, err := Extract(t.Context(), input, Extraction{Items: "i", Fields: map[string]Field{"value": {}}, Groups: map[string]Group{"nested": {Items: "i", Fields: map[string]Field{"value": {}}}}})
	if err != nil || len(result.Items) != 2000 {
		t.Fatalf("Item bound lost: %d, %v", len(result.Items), err)
	}
	result, err = Extract(t.Context(), input, Extraction{Items: "article", Groups: map[string]Group{"nested": {Items: "i", Fields: map[string]Field{"value": {}}}}})
	if err != nil || len(result.Items[0]["nested"].([]any)) != 200 {
		t.Fatalf("Entity bound lost: %v", err)
	}
}

func TestHTMLExtractionFirstRawPayload(t *testing.T) {
	for _, payload := range []string{"", " \n\t{\"value\":1}\n ", "\ufeff{\"value\":1}\u00a0"} {
		result, err := Extract(t.Context(), "<script>"+payload+"</script><script>ignored</script>", Extraction{
			Items: "script", Limit: 1, Fields: map[string]Field{"json": {RawText: true}},
		})
		if err != nil || len(result.Items) != 1 || result.Items[0]["json"] != payload {
			t.Fatalf("Raw payload changed: %#v, %v", result, err)
		}
	}
	for _, limit := range []int{-1, 2001} {
		if _, err := Extract(t.Context(), "<script>42</script>", Extraction{Items: "script", Limit: limit}); err == nil {
			t.Fatal("Accepted an invalid extraction limit")
		}
	}
	payload := "{\"value\":\"\x00\"}"
	if result, err := Extract(t.Context(), "<script>"+payload+"</script>", Extraction{Items: "script", Limit: 1, Fields: map[string]Field{"json": {RawText: true}}}); err != nil || result.Items[0]["json"] != payload {
		t.Fatalf("Literal NUL was not preserved: %#v, %v", result, err)
	}
}

type cancelDuringWork struct {
	context.Context
	calls  atomic.Int32
	ready  chan struct{}
	resume chan struct{}
}

func (c *cancelDuringWork) Err() error {
	if c.calls.Add(1) == 1000 {
		close(c.ready)
		<-c.resume
	}
	return c.Context.Err()
}

func TestHTMLProcessingCancelsInProgress(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	probe := &cancelDuringWork{Context: ctx, ready: make(chan struct{}), resume: make(chan struct{})}
	finished := make(chan error, 1)
	go func() { _, err := Markdown(probe, strings.Repeat("<p>News</p>", 2000), nil); finished <- err }()
	<-probe.ready
	cancel()
	close(probe.resume)
	if err := <-finished; !errors.Is(err, context.Canceled) {
		t.Fatalf("In-progress conversion ignored cancellation: %v", err)
	}
}

func TestMarkdownConverterConcurrentState(t *testing.T) {
	var workers sync.WaitGroup
	for index := range 8 {
		workers.Go(func() {
			input := strings.Repeat("word ", index+1)
			output, err := Markdown(t.Context(), "<p>"+input+"</p>", nil)
			if err != nil || output != strings.TrimSpace(input) {
				t.Errorf("Shared conversion state: %q, %v", output, err)
			}
		})
	}
	workers.Wait()
}

func stringPointer(value string) *string { return &value }
