package htmlprocessing

import (
	"context"
	"fmt"
	"strings"
	"sync"

	"github.com/JohannesKaufmann/html-to-markdown/v2/converter"
	"github.com/JohannesKaufmann/html-to-markdown/v2/plugin/base"
	"github.com/JohannesKaufmann/html-to-markdown/v2/plugin/commonmark"
	"github.com/JohannesKaufmann/html-to-markdown/v2/plugin/strikethrough"
	"github.com/JohannesKaufmann/html-to-markdown/v2/plugin/table"
	whatwg "github.com/nationallibraryofnorway/whatwg-url/url"
	"golang.org/x/net/html"
)

type conversionCanceled struct{ err error }

var markdownConverter = sync.OnceValue(func() *converter.Converter {
	result := converter.NewConverter(converter.WithPlugins(base.NewBasePlugin(), commonmark.NewCommonmarkPlugin(commonmark.WithBulletListMarker("*")), strikethrough.NewStrikethroughPlugin(), table.NewTablePlugin()))
	result.Register.Renderer(func(ctx converter.Context, _ converter.Writer, _ *html.Node) converter.RenderStatus {
		if err := ctx.Err(); err != nil {
			panic(conversionCanceled{err})
		}
		return converter.RenderTryNext
	}, converter.PriorityEarly-1)
	result.Register.RendererFor("input", converter.TagTypeInline, func(_ converter.Context, writer converter.Writer, node *html.Node) converter.RenderStatus {
		checkbox, checked := false, false
		for _, attribute := range node.Attr {
			if attribute.Key == "type" && attribute.Val == "checkbox" {
				checkbox = true
			}
			if attribute.Key == "checked" {
				checked = true
			}
		}
		if checkbox {
			if checked {
				writer.WriteString("[x] ")
			} else {
				writer.WriteString("[ ] ")
			}
		}
		return converter.RenderSuccess
	}, converter.PriorityEarly)
	return result
})

func unwrap(node *html.Node) {
	parent := node.Parent
	for node.FirstChild != nil {
		child := node.FirstChild
		node.RemoveChild(child)
		parent.InsertBefore(child, node)
	}
	parent.RemoveChild(node)
}

func markdownURL(value string, baseURL *string, image bool) (string, bool) {
	// Validate relative references without assigning them a content origin.
	base := "https://relative.invalid/"
	resolve := baseURL != nil && strings.HasPrefix(value, "/")
	if resolve {
		base = *baseURL
	}
	parsed, err := whatwg.ParseRef(base, value)
	if err != nil {
		return "", false
	}
	address := parsed.Href(false)
	scheme, _, _ := strings.Cut(address, ":")
	if !resolve {
		address = value
	}
	return address, scheme == "http" || scheme == "https" || (!image && (scheme == "mailto" || scheme == "tel"))
}

// Markdown shares one immutable converter configuration; DOMs and conversion
// state remain execution-local. Only our cancellation sentinel is recovered.
func Markdown(ctx context.Context, input string, baseURL *string) (result string, resultErr error) {
	defer func() {
		if failure := recover(); failure != nil {
			if canceled, ok := failure.(conversionCanceled); ok {
				resultErr = canceled.err
			} else {
				panic(failure)
			}
		}
	}()
	document, err := parse(ctx, input)
	if err != nil {
		return "", err
	}
	var tables []*html.Node
	err = walk(ctx, document, func(node *html.Node) error {
		if node.Type != html.ElementNode || node.Parent == nil {
			return nil
		}
		switch node.Data {
		case "script", "style", "iframe", "object", "embed", "template", "noscript":
			node.Parent.RemoveChild(node)
		case "a", "img":
			key := "href"
			if node.Data == "img" {
				key = "src"
			}
			valid := false
			attributes := node.Attr[:0]
			for _, attribute := range node.Attr {
				if attribute.Key == key {
					address, allowed := markdownURL(attribute.Val, baseURL, node.Data == "img")
					if attribute.Val == "" || !allowed {
						continue
					}
					attribute.Val, valid = address, true
				}
				attributes = append(attributes, attribute)
			}
			node.Attr = attributes
			if !valid {
				if node.Data == "a" {
					unwrap(node)
				} else {
					node.Parent.RemoveChild(node)
				}
			}
		case "caption":
			if node.Parent.Data == "table" && node.Parent.Parent != nil {
				table := node.Parent
				paragraph := &html.Node{Type: html.ElementNode, Data: "p"}
				for node.FirstChild != nil {
					child := node.FirstChild
					node.RemoveChild(child)
					paragraph.AppendChild(child)
				}
				table.Parent.InsertBefore(paragraph, table)
				table.RemoveChild(node)
			}
		case "table":
			tables = append(tables, node)
		}
		return nil
	})
	if err != nil {
		return "", err
	}
	for _, table := range tables {
		if table.Parent == nil {
			continue
		}
		hasRow := false
		if err := walk(ctx, table, func(node *html.Node) error {
			if node.Type == html.ElementNode && node.Data == "tr" {
				hasRow = true
			}
			return nil
		}); err != nil {
			return "", err
		}
		if !hasRow {
			unwrap(table)
		}
	}
	output, err := markdownConverter().ConvertNode(document, converter.WithContext(ctx))
	if err != nil {
		return "", err
	}
	if err := ctx.Err(); err != nil {
		return "", err
	}
	if len(output) > MaxBytes {
		return "", fmt.Errorf("HTML processing result exceeds 16 MiB")
	}
	return strings.TrimFunc(string(output), jsWhitespace), nil
}
