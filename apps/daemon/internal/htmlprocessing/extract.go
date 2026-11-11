package htmlprocessing

import (
	"context"
	"fmt"
	"strings"

	"github.com/PuerkitoBio/goquery"
	"golang.org/x/net/html"
)

type Field struct {
	Select      any     `json:"select,omitempty"`
	Scope       string  `json:"scope,omitempty"`
	Traverse    any     `json:"traverse,omitempty"`
	Attr        string  `json:"attr,omitempty"`
	Content     string  `json:"content,omitempty"`
	RawText     bool    `json:"rawText,omitempty"`
	BrSeparator *string `json:"brSeparator,omitempty"`
	All         bool    `json:"all,omitempty"`
	Separator   string  `json:"separator,omitempty"`
}
type Group struct {
	Items  string           `json:"items"`
	Fields map[string]Field `json:"fields"`
}
type Fields struct {
	Fields map[string]Field `json:"fields,omitempty"`
	Groups map[string]Group `json:"groups,omitempty"`
}
type Extraction struct {
	Items    string           `json:"items,omitempty"`
	Limit    int              `json:"limit,omitempty"`
	Fields   map[string]Field `json:"fields,omitempty"`
	Groups   map[string]Group `json:"groups,omitempty"`
	Metadata *Fields          `json:"metadata,omitempty"`
}
type Extracted struct {
	Items    []map[string]any `json:"items"`
	Metadata map[string]any   `json:"metadata,omitempty"`
}
type traversal struct {
	kind     string
	selector *queryPlan
}
type fieldPlan struct {
	field     Field
	selectors []*queryPlan
	traverse  []traversal
}
type groupPlan struct {
	selector *queryPlan
	fields   map[string]fieldPlan
}
type fieldsPlan struct {
	fields map[string]fieldPlan
	groups map[string]groupPlan
}
type selectorCompiler struct {
	ctx         context.Context
	selectors   map[string]*queryPlan
	fields      int
	roots       []*html.Node
	markers     []string
	depth       int
	annotations int
	attributes  map[string]bool
}

func (c *selectorCompiler) compileFields(input map[string]Field) (map[string]fieldPlan, error) {
	result := map[string]fieldPlan{}
	for key, field := range input {
		if err := c.ctx.Err(); err != nil {
			return nil, err
		}
		c.fields++
		if c.fields > 512 {
			return nil, fmt.Errorf("HTML extraction exceeds 512 fields")
		}
		if field.Scope != "" && field.Scope != "document" && field.Scope != "item" {
			return nil, fmt.Errorf("Invalid HTML field scope")
		}
		if field.Content != "" && field.Content != "text" && field.Content != "html" && field.Content != "outerHtml" {
			return nil, fmt.Errorf("Invalid HTML field content")
		}
		plan := fieldPlan{field: field}
		if field.BrSeparator != nil {
			root, err := parseDOM(c.ctx, *field.BrSeparator)
			if err != nil {
				return nil, err
			}
			var separator strings.Builder
			if err := walk(c.ctx, root, func(node *html.Node) error {
				if node.Type == html.TextNode {
					separator.WriteString(node.Data)
				}
				return nil
			}); err != nil {
				return nil, err
			}
			value := separator.String()
			plan.field.BrSeparator = &value
		}
		selectors := []string{""}
		switch value := field.Select.(type) {
		case nil:
		case string:
			selectors = []string{value}
		case []any:
			selectors = nil
			for _, entry := range value {
				text, ok := entry.(string)
				if !ok {
					return nil, fmt.Errorf("HTML selectors must be strings")
				}
				selectors = append(selectors, text)
			}
		case []string:
			selectors = value
		default:
			return nil, fmt.Errorf("Invalid HTML field selector")
		}
		for _, selector := range selectors {
			compiled, err := c.selector(selector)
			if err != nil {
				return nil, err
			}
			plan.selectors = append(plan.selectors, compiled)
		}
		traversals := []any{}
		switch value := field.Traverse.(type) {
		case nil:
		case []any:
			traversals = value
		case map[string]any:
			traversals = []any{value}
		default:
			return nil, fmt.Errorf("Invalid HTML traversal")
		}
		for _, value := range traversals {
			entry, ok := value.(map[string]any)
			if !ok {
				return nil, fmt.Errorf("Invalid HTML traversal")
			}
			kind, _ := entry["type"].(string)
			selector, _ := entry["selector"].(string)
			if kind != "closest" && kind != "next" && kind != "parent" && kind != "previous" && kind != "siblings" {
				return nil, fmt.Errorf("Invalid HTML traversal")
			}
			compiled, err := c.selector(selector)
			if err != nil {
				return nil, err
			}
			if kind == "closest" && compiled == nil {
				return nil, fmt.Errorf("Closest traversal requires a selector")
			}
			plan.traverse = append(plan.traverse, traversal{kind, compiled})
		}
		result[key] = plan
	}
	return result, nil
}

func (c *selectorCompiler) compile(input Fields) (fieldsPlan, error) {
	fields, err := c.compileFields(input.Fields)
	if err != nil {
		return fieldsPlan{}, err
	}
	if len(input.Groups) > 32 {
		return fieldsPlan{}, fmt.Errorf("HTML extraction exceeds 32 groups")
	}
	result := fieldsPlan{fields: fields, groups: map[string]groupPlan{}}
	for key, group := range input.Groups {
		if _, exists := input.Fields[key]; exists {
			return fieldsPlan{}, fmt.Errorf("Duplicate HTML extraction field")
		}
		selector, err := c.selector(group.Items)
		if err != nil {
			return fieldsPlan{}, err
		}
		fields, err := c.compileFields(group.Fields)
		if err != nil {
			return fieldsPlan{}, err
		}
		result.groups[key] = groupPlan{selector, fields}
	}
	return result, nil
}

func selectField(root, document *goquery.Selection, plan fieldPlan) (*goquery.Selection, error) {
	if plan.field.Scope == "document" {
		root = document
	}
	for _, traversal := range plan.traverse {
		switch traversal.kind {
		case "parent":
			root = root.Parent()
		case "closest":
			root = root.ClosestMatcher(traversal.selector)
		case "next":
			root = root.Next()
		case "previous":
			root = root.Prev()
		case "siblings":
			root = root.Siblings()
		}
		if traversal.kind != "closest" && traversal.selector != nil {
			root = root.FilterMatcher(traversal.selector)
		}
	}
	for _, selector := range plan.selectors {
		selected := root
		if selector != nil {
			selected = selector.find(root)
		}
		if selected.Length() > 0 {
			return selected, nil
		}
	}
	return root.Slice(0, 0), nil
}

func nodeValue(ctx context.Context, node *html.Node, field Field, limit int) (string, bool, error) {
	if node == nil {
		return "", false, nil
	}
	if field.Attr != "" {
		for _, attribute := range node.Attr {
			if attribute.Key == field.Attr && attribute.Namespace != "newsnext:selector" {
				if len(attribute.Val) > limit {
					return "", false, fmt.Errorf("HTML processing result exceeds 16 MiB")
				}
				return attribute.Val, true, nil
			}
		}
		return "", false, nil
	}
	buffer := &limitedBuffer{limit: limit}
	if field.Content == "html" || field.Content == "outerHtml" {
		if field.Content == "outerHtml" {
			if err := renderExtraction(ctx, buffer, node); err != nil {
				return "", false, err
			}
		} else {
			for child := node.FirstChild; child != nil; child = child.NextSibling {
				if err := renderExtraction(ctx, buffer, child); err != nil {
					return "", false, err
				}
			}
		}
		return buffer.String(), true, ctx.Err()
	}
	err := walk(ctx, node, func(current *html.Node) error {
		text := ""
		if current.Type == html.TextNode {
			text = current.Data
		} else if current.Type == html.ElementNode && current.Data == "br" && field.BrSeparator != nil {
			text = *field.BrSeparator
		}
		_, err := buffer.WriteString(text)
		return err
	})
	if err != nil {
		return "", false, err
	}
	if field.RawText {
		return buffer.String(), true, nil
	}
	value := strings.TrimFunc(buffer.String(), jsWhitespace)
	return value, value != "", nil
}

func extractFields(ctx context.Context, root, document *goquery.Selection, fields map[string]fieldPlan, remaining *int) (map[string]any, error) {
	result := map[string]any{}
	for key, plan := range fields {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		selected, err := selectField(root, document, plan)
		if err != nil {
			return nil, err
		}
		count := selected.Length()
		if !plan.field.All {
			count = min(count, 1)
		}
		values := []string{}
		size := 0
		for index := range count {
			value, present, err := nodeValue(ctx, selected.Get(index), plan.field, *remaining-size)
			if err != nil {
				return nil, err
			}
			if present {
				if len(values) > 0 {
					size += len(plan.field.Separator)
				}
				size += len(value)
				if size > *remaining {
					return nil, fmt.Errorf("HTML processing result exceeds 16 MiB")
				}
				values = append(values, value)
			}
		}
		if plan.field.All {
			result[key] = strings.Join(values, plan.field.Separator)
		} else if len(values) > 0 {
			result[key] = values[0]
		}
		*remaining -= size
	}
	return result, nil
}

func extractRow(ctx context.Context, root, document *goquery.Selection, plan fieldsPlan, remaining *int) (map[string]any, error) {
	result, err := extractFields(ctx, root, document, plan.fields, remaining)
	if err != nil {
		return nil, err
	}
	for key, group := range plan.groups {
		rows := []any{}
		if group.selector != nil {
			selected := group.selector.find(root)
			for index := range min(selected.Length(), 200) {
				row, err := extractFields(ctx, selected.Eq(index), document, group.fields, remaining)
				if err != nil {
					return nil, err
				}
				rows = append(rows, row)
			}
		}
		result[key] = rows
	}
	return result, nil
}

// Extract parses once and transfers only selected values across the VM boundary.
func Extract(ctx context.Context, input string, options Extraction) (Extracted, error) {
	root, err := parseDOM(ctx, input)
	if err != nil {
		return Extracted{}, err
	}
	if options.Limit < 0 || options.Limit > 2000 {
		return Extracted{}, fmt.Errorf("HTML extraction limit must be between 0 and 2000")
	}
	limit := 2000
	if options.Limit > 0 {
		limit = options.Limit
	}
	compiler := &selectorCompiler{ctx: ctx, selectors: map[string]*queryPlan{}, roots: []*html.Node{root}}
	defer compiler.close()
	items, err := compiler.selector(options.Items)
	if err != nil {
		return Extracted{}, err
	}
	plan, err := compiler.compile(Fields{options.Fields, options.Groups})
	if err != nil {
		return Extracted{}, err
	}
	var metadata fieldsPlan
	if options.Metadata != nil {
		metadata, err = compiler.compile(*options.Metadata)
		if err != nil {
			return Extracted{}, err
		}
	}
	document := goquery.NewDocumentFromNode(root).Selection
	result := Extracted{Items: []map[string]any{}}
	remaining := MaxBytes
	if items != nil {
		selected := items.find(document)
		for index := range min(selected.Length(), limit) {
			row, err := extractRow(ctx, selected.Eq(index), document, plan, &remaining)
			if err != nil {
				return Extracted{}, err
			}
			result.Items = append(result.Items, row)
		}
	}
	if options.Metadata != nil {
		result.Metadata, err = extractRow(ctx, document, document, metadata, &remaining)
		if err != nil {
			return Extracted{}, err
		}
	}
	return result, ctx.Err()
}
