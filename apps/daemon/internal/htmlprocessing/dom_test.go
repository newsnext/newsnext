package htmlprocessing

import (
	"context"
	"strings"
	"testing"
)

func textPointer(value string) *string { return &value }

func TestDOMExecutionIsolationAndBudgets(t *testing.T) {
	dom := NewDOM(t.Context())
	root, err := dom.Execute(DOMRequest{Op: "parse", Value: textPointer("<article>One</article>")})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := NewDOM(t.Context()).Execute(DOMRequest{Op: "text", Nodes: []int{root.(int)}}); err == nil {
		t.Fatal("Accepted another execution's handle")
	}
	for range 255 {
		if _, err := dom.Execute(DOMRequest{Op: "parse", Value: textPointer("<p/>")}); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := dom.Execute(DOMRequest{Op: "parse", Value: textPointer("<p/>")}); err == nil {
		t.Fatal("Exceeded the document budget")
	}
	if _, err := NewDOM(t.Context()).Execute(DOMRequest{Op: "parse", Value: textPointer(strings.Repeat("x", MaxBytes+1))}); err == nil {
		t.Fatal("Accepted oversized input")
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := NewDOM(ctx).Execute(DOMRequest{Op: "parse", Value: textPointer("<p/>")}); err != context.Canceled {
		t.Fatal(err)
	}
}

func TestDOMRejectsCyclesAndExcessiveMutationDepth(t *testing.T) {
	dom := NewDOM(t.Context())
	root, err := dom.Execute(DOMRequest{Op: "parse", Value: textPointer("<main><article>One</article></main>")})
	if err != nil {
		t.Fatal(err)
	}
	nodes, err := dom.Execute(DOMRequest{Op: "find", Nodes: []int{root.(int)}, Selector: "article"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := dom.Execute(DOMRequest{Op: "append", Nodes: nodes.([]int), Targets: []int{root.(int)}}); err == nil {
		t.Fatal("Accepted an ancestor insertion")
	}
	deep := strings.Repeat("<div>", maxDepth) + strings.Repeat("</div>", maxDepth)
	if _, err := dom.Execute(DOMRequest{Op: "append", Nodes: nodes.([]int), Value: &deep}); err == nil {
		t.Fatal("Mutation bypassed the nesting limit")
	}
	text, err := dom.Execute(DOMRequest{Op: "text", Nodes: nodes.([]int)})
	if err != nil || text != "One" {
		t.Fatalf("Rejected mutation changed the document: %v,%v", text, err)
	}
}

func TestDOMCleansSelectorAnnotations(t *testing.T) {
	dom := NewDOM(t.Context())
	root, err := dom.Execute(DOMRequest{Op: "parse", Value: textPointer("<p>Alpha</p><p>alpha</p>")})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := dom.Execute(DOMRequest{Op: "find", Nodes: []int{root.(int)}, Selector: "p:contains(Alpha):unknown"}); err == nil {
		t.Fatal("Accepted an unknown selector")
	}
	output, err := dom.Execute(DOMRequest{Op: "html", Nodes: []int{root.(int)}})
	if err != nil || output != "<p>Alpha</p><p>alpha</p>" {
		t.Fatalf("Temporary selector state leaked: %v,%v", output, err)
	}
}

func TestExtractionHidesSelectorAnnotations(t *testing.T) {
	result, err := Extract(t.Context(), "<p>Alpha</p><p>alpha</p>", Extraction{Items: "p:contains(Alpha)", Fields: map[string]Field{
		"markup": {Content: "outerHtml"}, "internal": {Attr: "data-newsnext-selector-0"},
	}})
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Items) != 1 || result.Items[0]["markup"] != "<p>Alpha</p>" {
		t.Fatalf("Unexpected selector result: %#v", result)
	}
	if _, present := result.Items[0]["internal"]; present {
		t.Fatal("Selector annotation became authored data")
	}
}

func TestSelectorsBoundAnnotationsAndRetainAuthoredAttributes(t *testing.T) {
	input := strings.Repeat("<p>Text</p>", maxNodes)
	dom := NewDOM(t.Context())
	root, err := dom.Execute(DOMRequest{Op: "parse", Value: &input})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := dom.Execute(DOMRequest{Op: "find", Nodes: []int{root.(int)}, Selector: "p:is(p):is(p):is(p):is(p):is(p)"}); err == nil {
		t.Fatal("Accepted unbounded temporary selector state")
	}
	output, err := dom.Execute(DOMRequest{Op: "html", Nodes: []int{root.(int)}})
	if err != nil || output != input {
		t.Fatalf("Failed selector changed its DOM: %v", err)
	}
	result, err := Extract(t.Context(), `<p data-newsnext-selector-0="authored">Alpha</p>`, Extraction{Items: "p:contains(Alpha)", Fields: map[string]Field{"attribute": {Attr: "data-newsnext-selector-0"}}})
	if err != nil || result.Items[0]["attribute"] != "authored" {
		t.Fatalf("Selector collided with an authored attribute: %#v,%v", result, err)
	}
}

func TestAttributeCharacterPreservation(t *testing.T) {
	var characters strings.Builder
	for character := rune(0xe000); character <= 0xf8ff; character++ {
		characters.WriteRune(character)
	}
	value := "A\r\nB\x00" + characters.String()
	result, err := Extract(t.Context(), "<p title = \""+value+"\"></p>", Extraction{Items: "p", Fields: map[string]Field{"attribute": {Attr: "title"}}})
	if err != nil || len(result.Items) != 1 || result.Items[0]["attribute"] != value {
		t.Fatalf("Character preservation changed an authored attribute: %v", err)
	}
}
