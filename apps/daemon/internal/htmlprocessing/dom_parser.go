package htmlprocessing

import (
	"context"
	"errors"
	"fmt"
	"io"
	"strings"
	"unicode/utf8"

	"golang.org/x/net/html"
	"golang.org/x/net/html/atom"
)

// parseDOM builds the non-browser tree used by the SDK's htmlparser2 backend.
// Markdown intentionally retains HTML5 tree construction in parse.
func parseDOM(ctx context.Context, input string) (*html.Node, error) {
	if err := checkInput(ctx, input); err != nil {
		return nil, err
	}
	root := &html.Node{Type: html.DocumentNode}
	stack := []*html.Node{root}
	tokens := html.NewTokenizer(contextReader{ctx, strings.NewReader(input)})
	tokens.AllowCDATA(true)
	offset := 0
	rawNodes := map[*html.Node]bool{}
	elements, nodes := 0, 0
	appendNode := func(node *html.Node) error {
		nodes++
		if nodes > maxNodes*4 {
			return fmt.Errorf("HTML exceeds its node limit")
		}
		parent := stack[len(stack)-1]
		if node.Type == html.TextNode && parent.LastChild != nil && parent.LastChild.Type == html.TextNode {
			parent.LastChild.Data += node.Data
		} else {
			parent.AppendChild(node)
		}
		return nil
	}
	for {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		kind := tokens.Next()
		if kind == html.ErrorToken {
			if err := tokens.Err(); !errors.Is(err, io.EOF) {
				return nil, err
			}
			break
		}
		start := offset
		raw := string(tokens.Raw())
		offset += len(raw)
		token := tokens.Token()
		if kind == html.StartTagToken || kind == html.SelfClosingTagToken {
			var err error
			token, err = preserveTagCharacters(raw, token)
			if err != nil {
				return nil, err
			}
		}
		if kind == html.CommentToken && strings.HasPrefix(raw, "<!--") {
			end := strings.Index(input[start+4:], "-->")
			next := len(input)
			if end < 0 {
				token.Data = input[start+4:]
			} else {
				token.Data = input[start+4 : start+4+end]
				next = start + 4 + end + 3
			}
			if next != offset {
				offset = next
				tokens = html.NewTokenizer(contextReader{ctx, strings.NewReader(input[offset:])})
				tokens.AllowCDATA(true)
			}
		}
		switch kind {
		case html.StartTagToken, html.SelfClosingTagToken:
			elements++
			if elements > maxNodes {
				return nil, fmt.Errorf("HTML exceeds 100000 elements")
			}
			for len(stack) > 1 && impliesClose(token.Data, stack[len(stack)-1].Data) {
				stack = stack[:len(stack)-1]
			}
			parent := stack[len(stack)-1]
			foreign := parent.Namespace != "" && !integrationPoint(parent.Data)
			if token.Data == "svg" || token.Data == "math" {
				foreign = true
			}
			node := &html.Node{Type: html.ElementNode, Data: token.Data, DataAtom: atom.Lookup([]byte(token.Data))}
			if foreign {
				node.Namespace = "foreign"
			}
			seen := map[string]bool{}
			for _, attribute := range token.Attr {
				if !seen[attribute.Key] {
					node.Attr = append(node.Attr, attribute)
					seen[attribute.Key] = true
				}
			}
			if err := appendNode(node); err != nil {
				return nil, err
			}
			if !voidElement(node.Data) && !(foreign && kind == html.SelfClosingTagToken) {
				stack = append(stack, node)
				if len(stack) > maxDepth+1 {
					return nil, fmt.Errorf("HTML exceeds its nesting limit")
				}
			}
			switch token.Data {
			case "script", "style", "title", "textarea", "xmp":
				if kind == html.StartTagToken {
					rawNodes[node] = true
				} else {
					tokens.NextIsNotRawText()
				}
			default:
				tokens.NextIsNotRawText()
			}
		case html.EndTagToken:
			found := false
			for index := len(stack) - 1; index > 0; index-- {
				if stack[index].Data == token.Data {
					stack = stack[:index]
					found = true
					break
				}
			}
			if !found && (token.Data == "p" || token.Data == "br") {
				if err := appendNode(&html.Node{Type: html.ElementNode, Data: token.Data, DataAtom: atom.Lookup([]byte(token.Data))}); err != nil {
					return nil, err
				}
			}
		case html.TextToken:
			parent := stack[len(stack)-1]
			data := raw
			if strings.HasPrefix(raw, "<![CDATA[") && !rawNodes[parent] {
				data = strings.TrimSuffix(raw[2:], ">")
				if err := appendNode(&html.Node{Type: html.CommentNode, Data: data}); err != nil {
					return nil, err
				}
				continue
			}
			if !rawNodes[parent] || parent.Data == "title" {
				data = html.UnescapeString(data)
			}
			if data != "" {
				if err := appendNode(&html.Node{Type: html.TextNode, Data: data}); err != nil {
					return nil, err
				}
			}
		case html.CommentToken, html.DoctypeToken:
			if strings.HasPrefix(raw, "<!--") {
				if err := appendNode(&html.Node{Type: html.CommentNode, Data: token.Data}); err != nil {
					return nil, err
				}
			} else if strings.HasPrefix(raw, "<!") || strings.HasPrefix(raw, "<?") {
				if !strings.HasSuffix(raw, ">") {
					if err := appendNode(&html.Node{Type: html.TextNode, Data: raw[2:]}); err != nil {
						return nil, err
					}
				} else if err := appendNode(&html.Node{Type: html.DoctypeNode, Data: raw[1 : len(raw)-1]}); err != nil {
					return nil, err
				}
			} else if err := appendNode(&html.Node{Type: html.CommentNode, Data: token.Data}); err != nil {
				return nil, err
			}
		}
	}
	return root, nil
}

func integrationPoint(tag string) bool {
	switch strings.ToLower(tag) {
	case "mi", "mo", "mn", "ms", "mtext", "annotation-xml", "foreignobject", "desc", "title":
		return true
	}
	return false
}

func impliesClose(open, current string) bool {
	switch open {
	case "tr":
		return current == "tr" || current == "th" || current == "td"
	case "th":
		return current == "th"
	case "td":
		return current == "thead" || current == "th" || current == "td"
	case "body":
		return current == "head" || current == "link" || current == "script"
	case "li", "option":
		return current == open
	case "optgroup":
		return current == "optgroup" || current == "option"
	case "select", "input", "output", "button", "datalist", "textarea":
		switch current {
		case "input", "option", "optgroup", "select", "button", "datalist", "textarea":
			return true
		}
	case "dd", "dt":
		return current == "dd" || current == "dt"
	case "rt", "rp":
		return current == "rt" || current == "rp"
	case "tbody", "tfoot":
		return current == "thead" || current == "tbody"
	case "p", "h1", "h2", "h3", "h4", "h5", "h6", "address", "article", "aside", "blockquote", "details", "div", "dl", "fieldset", "figcaption", "figure", "footer", "form", "header", "hr", "main", "nav", "ol", "pre", "section", "table", "ul":
		return current == "p"
	}
	return false
}

// Re-tokenize only tags containing characters the HTML5 tokenizer normalizes.
// Pick a sentinel absent from decoded entities too, so authored entities survive.
func preserveTagCharacters(raw string, token html.Token) (html.Token, error) {
	if !strings.ContainsAny(raw, "\x00\r") {
		return token, nil
	}
	sentinel := ""
	if strings.ContainsRune(raw, 0) {
		var err error
		sentinel, err = attributeSentinel(raw)
		if err != nil {
			return html.Token{}, err
		}
	}
	var output strings.Builder
	state := 0
	var quote byte
	for index := 0; index < len(raw); index++ {
		character := raw[index]
		if character == 0 {
			output.WriteString(sentinel)
		} else if character == '\r' && state == 4 {
			output.WriteString("&#13;")
		} else {
			output.WriteByte(character)
		}
		space := character == ' ' || character == '\t' || character == '\r' || character == '\n' || character == '\f'
		switch state {
		case 0:
			if space {
				state = 1
			}
		case 1:
			if character == '=' {
				state = 3
			} else if !space && character != '/' && character != '>' {
				state = 2
			}
		case 2:
			if character == '=' {
				state = 3
			} else if space {
				state = 1
			}
		case 3:
			if character == '\'' || character == '"' {
				quote = character
				state = 4
			} else if !space {
				state = 5
			}
		case 4:
			if character == quote {
				state = 1
			}
		case 5:
			if space {
				state = 1
			}
		}
	}
	tokenizer := html.NewTokenizer(strings.NewReader(output.String()))
	tokenizer.Next()
	result := tokenizer.Token()
	if sentinel != "" {
		result.Data = strings.ReplaceAll(result.Data, sentinel, "\x00")
		for index := range result.Attr {
			result.Attr[index].Key = strings.ReplaceAll(result.Attr[index].Key, sentinel, "\x00")
			result.Attr[index].Val = strings.ReplaceAll(result.Attr[index].Val, sentinel, "\x00")
		}
	}
	return result, nil
}

// Keep the preservation bitmap off the ordinary tag-tokenization stack.
func attributeSentinel(raw string) (string, error) {
	decoded := html.UnescapeString(raw)
	var used [utf8.MaxRune/64 + 1]uint64
	for _, character := range decoded {
		used[character/64] |= uint64(1) << uint(character%64)
	}
	for character := rune(0xe000); character <= utf8.MaxRune; character++ {
		if used[character/64]&(uint64(1)<<uint(character%64)) == 0 {
			return string(character), nil
		}
	}
	return "", fmt.Errorf("HTML attribute exhausts character preservation capacity")
}
