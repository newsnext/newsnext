package server

import (
	"bytes"
	"context"
	"encoding/xml"
	"fmt"
	"io"
	"regexp"
	"strings"

	"golang.org/x/net/html/charset"
	"golang.org/x/text/encoding/unicode"
	"golang.org/x/text/transform"
)

type xmlNode struct {
	name                 string
	attributes, children Object
	text                 strings.Builder
}

func xmlName(name xml.Name) string {
	if name.Space != "" {
		return name.Space + ":" + name.Local
	}
	return name.Local
}
func parseXML(source string) (any, error) {
	return parseXMLContext(context.Background(), source)
}

func parseXMLContext(ctx context.Context, source string) (any, error) {
	if len(source) > 16<<20 {
		return nil, fmt.Errorf("XML document exceeds 16 MiB")
	}
	data := []byte(source)
	if bytes.HasPrefix(data, []byte{0xff, 0xfe}) || bytes.HasPrefix(data, []byte{0xfe, 0xff}) || bytes.HasPrefix(data, []byte{'<', 0}) || bytes.HasPrefix(data, []byte{0, '<'}) {
		order := unicode.LittleEndian
		if bytes.HasPrefix(data, []byte{0xfe, 0xff}) || bytes.HasPrefix(data, []byte{0, '<'}) {
			order = unicode.BigEndian
		}
		decoded, _, err := transform.Bytes(unicode.UTF16(order, unicode.UseBOM).NewDecoder(), data)
		if err != nil {
			return nil, err
		}
		source = regexp.MustCompile(`(?i)encoding\s*=\s*["'][^"']+["']`).ReplaceAllString(string(decoded), `encoding="utf-8"`)
	}
	decoder := xml.NewDecoder(strings.NewReader(source))
	decoder.CharsetReader = charset.NewReaderLabel
	root := Object{}
	stack := []*xmlNode{}
	roots := 0
	elements := 0
	for {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		token, err := decoder.RawToken()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, err
		}
		switch token := token.(type) {
		case xml.StartElement:
			elements++
			if elements > 100000 || len(stack) >= 256 {
				return nil, fmt.Errorf("XML document exceeds its element or nesting limit")
			}
			if len(stack) == 0 {
				roots++
				if roots > 1 {
					return nil, fmt.Errorf("XML requires one root element")
				}
			}
			node := &xmlNode{name: xmlName(token.Name), attributes: Object{}, children: Object{}}
			for _, attribute := range token.Attr {
				node.attributes["@"+xmlName(attribute.Name)] = attribute.Value
			}
			stack = append(stack, node)
		case xml.CharData:
			if len(stack) > 0 {
				stack[len(stack)-1].text.Write(token)
			} else if strings.TrimSpace(string(token)) != "" {
				return nil, fmt.Errorf("Text outside XML root")
			}
		case xml.EndElement:
			if len(stack) == 0 {
				return nil, fmt.Errorf("Unexpected closing XML element")
			}
			node := stack[len(stack)-1]
			if node.name != xmlName(token.Name) {
				return nil, fmt.Errorf("Mismatched XML elements")
			}
			stack = stack[:len(stack)-1]
			text := strings.TrimSpace(node.text.String())
			var value any = text
			if len(node.children) > 0 || len(node.attributes) > 0 {
				for key, value := range node.attributes {
					node.children[key] = value
				}
				if text != "" {
					node.children["#text"] = text
				}
				value = node.children
			}
			parent := root
			if len(stack) > 0 {
				parent = stack[len(stack)-1].children
			}
			previous, exists := parent[node.name]
			if !exists {
				parent[node.name] = value
			} else if list, ok := previous.([]any); ok {
				parent[node.name] = append(list, value)
			} else {
				parent[node.name] = []any{previous, value}
			}
		}
	}
	if roots != 1 || len(stack) > 0 {
		return nil, fmt.Errorf("Incomplete XML document")
	}
	return root, nil
}
