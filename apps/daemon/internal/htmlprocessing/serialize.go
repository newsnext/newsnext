package htmlprocessing

import (
	"context"
	"strconv"

	"golang.org/x/net/html"
)

// Match Cheerio's default XML entity encoding, including non-ASCII characters.
func writeEncodedHTML(ctx context.Context, output *limitedBuffer, value string) error {
	start := 0
	for index, character := range value {
		if err := ctx.Err(); err != nil {
			return err
		}
		escaped := ""
		switch character {
		case '&':
			escaped = "&amp;"
		case '<':
			escaped = "&lt;"
		case '>':
			escaped = "&gt;"
		case '"':
			escaped = "&quot;"
		case '\'':
			escaped = "&apos;"
		default:
			if character > 127 || character == '$' {
				escaped = "&#x" + strconv.FormatInt(int64(character), 16) + ";"
			}
		}
		if escaped == "" {
			continue
		}
		if _, err := output.WriteString(value[start:index]); err != nil {
			return err
		}
		if _, err := output.WriteString(escaped); err != nil {
			return err
		}
		start = index + len(string(character))
	}
	_, err := output.WriteString(value[start:])
	return err
}

func voidElement(tag string) bool {
	switch tag {
	case "area", "base", "basefont", "br", "col", "command", "embed", "frame", "hr", "img", "input", "isindex", "keygen", "link", "meta", "param", "source", "track", "wbr":
		return true
	}
	return false
}

// Match the existing HTML serializer's omitted empty attributes and void tags.
// SVG and MathML use the HTML foreign-content serialization rules.
func renderExtraction(ctx context.Context, output *limitedBuffer, node *html.Node) error {
	return renderDOM(ctx, output, node, false)
}

func renderDOM(ctx context.Context, output *limitedBuffer, node *html.Node, foreign bool) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	write := func(value string) error { _, err := output.WriteString(value); return err }
	switch node.Type {
	case html.TextNode:
		if !foreign && node.Parent != nil && rawElement(node.Parent.Data) {
			return write(node.Data)
		}
		return writeEncodedHTML(ctx, output, node.Data)
	case html.CommentNode:
		if err := write("<!--"); err != nil {
			return err
		}
		if err := write(node.Data); err != nil {
			return err
		}
		return write("-->")
	case html.DoctypeNode:
		return write("<" + node.Data + ">")
	case html.ElementNode:
		if foreign && node.Parent != nil && integrationPoint(node.Parent.Data) {
			foreign = false
		}
		if node.Data == "svg" || node.Data == "math" {
			foreign = true
		}
		name := node.Data
		if foreign {
			name = foreignName(name, foreignElements)
		}
		if err := write("<" + name); err != nil {
			return err
		}
		for _, attribute := range node.Attr {
			if attribute.Namespace == "newsnext:selector" {
				continue
			}
			key := attribute.Key
			if foreign {
				key = foreignName(key, foreignAttributes)
			}
			if err := write(" " + key); err != nil {
				return err
			}
			if attribute.Val == "" && !foreign {
				continue
			}
			if err := write("=\""); err != nil {
				return err
			}
			if err := writeEncodedHTML(ctx, output, attribute.Val); err != nil {
				return err
			}
			if err := write("\""); err != nil {
				return err
			}
		}
		if foreign && node.FirstChild == nil {
			return write("/>")
		}
		if err := write(">"); err != nil {
			return err
		}
	}
	for child := node.FirstChild; child != nil; child = child.NextSibling {
		if err := renderDOM(ctx, output, child, foreign); err != nil {
			return err
		}
	}
	if node.Type == html.ElementNode && (foreign || !voidElement(node.Data)) {
		name := node.Data
		if foreign {
			name = foreignName(name, foreignElements)
		}
		return write("</" + name + ">")
	}
	return nil
}

func rawElement(tag string) bool {
	switch tag {
	case "script", "style", "xmp", "iframe", "noembed", "noframes", "plaintext", "noscript":
		return true
	}
	return false
}
func foreignName(name string, names map[string]string) string {
	if value, ok := names[name]; ok {
		return value
	}
	return name
}
