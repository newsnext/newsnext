package htmlprocessing

import (
	"context"
	"errors"
	"fmt"
	"io"
	"strings"

	"golang.org/x/net/html"
	"golang.org/x/net/html/atom"
)

const (
	MaxBytes = 16 << 20
	maxNodes = 100000
	maxDepth = 256
)

func checkInput(ctx context.Context, input string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if len(input) > MaxBytes {
		return fmt.Errorf("HTML input exceeds 16 MiB")
	}
	return nil
}

type contextReader struct {
	ctx    context.Context
	reader io.Reader
}

func (r contextReader) Read(buffer []byte) (int, error) {
	if err := r.ctx.Err(); err != nil {
		return 0, err
	}
	return r.reader.Read(buffer)
}

func parse(ctx context.Context, input string) (*html.Node, error) {
	if err := checkInput(ctx, input); err != nil {
		return nil, err
	}
	// Count before constructing the DOM so oversized trees cannot allocate freely.
	tokens := html.NewTokenizer(contextReader{ctx, strings.NewReader(input)})
	elements, document := 0, false
	for {
		kind := tokens.Next()
		if kind == html.ErrorToken {
			if err := tokens.Err(); !errors.Is(err, io.EOF) {
				return nil, err
			}
			break
		}
		if kind == html.StartTagToken || kind == html.SelfClosingTagToken {
			elements++
			if elements > maxNodes {
				return nil, fmt.Errorf("HTML exceeds 100000 elements")
			}
			name, _ := tokens.TagName()
			if string(name) == "html" || string(name) == "head" || string(name) == "body" {
				document = true
			}
		}
		if kind == html.DoctypeToken {
			document = true
		}
	}
	reader := contextReader{ctx, strings.NewReader(input)}
	var root *html.Node
	if document {
		var err error
		root, err = html.Parse(reader)
		if err != nil {
			return nil, err
		}
	} else {
		children, err := html.ParseFragment(reader, &html.Node{Type: html.ElementNode, Data: "body", DataAtom: atom.Body})
		if err != nil {
			return nil, err
		}
		root = &html.Node{Type: html.DocumentNode}
		for _, child := range children {
			root.AppendChild(child)
		}
	}
	if err := walk(ctx, root, func(*html.Node) error { return nil }); err != nil {
		return nil, err
	}
	return root, nil
}

func walk(ctx context.Context, root *html.Node, visit func(*html.Node) error) error {
	type entry struct {
		node  *html.Node
		depth int
	}
	stack := []entry{{root, 0}}
	nodes := 0
	for len(stack) > 0 {
		current := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		if err := ctx.Err(); err != nil {
			return err
		}
		nodes++
		if nodes > maxNodes*4 || current.depth > maxDepth {
			return fmt.Errorf("HTML exceeds its node or nesting limit")
		}
		// Capture children first; visitors may remove or move the current node.
		for child := current.node.LastChild; child != nil; child = child.PrevSibling {
			stack = append(stack, entry{child, current.depth + 1})
		}
		if err := visit(current.node); err != nil {
			return err
		}
	}
	return nil
}

type limitedBuffer struct {
	strings.Builder
	limit int
}

func (b *limitedBuffer) WriteString(value string) (int, error) {
	if len(value) > b.limit-b.Len() {
		return 0, fmt.Errorf("HTML processing result exceeds 16 MiB")
	}
	return b.Builder.WriteString(value)
}

func (b *limitedBuffer) WriteByte(value byte) error {
	if b.Len() >= b.limit {
		return fmt.Errorf("HTML processing result exceeds 16 MiB")
	}
	return b.Builder.WriteByte(value)
}

func (b *limitedBuffer) Write(data []byte) (int, error) {
	if len(data) > b.limit-b.Len() {
		return 0, fmt.Errorf("HTML processing result exceeds 16 MiB")
	}
	return b.Builder.Write(data)
}

func jsWhitespace(character rune) bool {
	return character == '\ufeff' || character == '\t' || character == '\n' || character == '\v' || character == '\f' || character == '\r' || character == ' ' || character == '\u00a0' || character == '\u1680' || (character >= '\u2000' && character <= '\u200a') || character == '\u2028' || character == '\u2029' || character == '\u202f' || character == '\u205f' || character == '\u3000'
}
