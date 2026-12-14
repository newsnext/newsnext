package htmlprocessing

import (
	"context"
	"fmt"
	"strings"

	"github.com/PuerkitoBio/goquery"
	"golang.org/x/net/html"
)

// DOM owns native handles for one script execution. It is never shared by VMs.
type DOM struct {
	ctx              context.Context
	nodes            map[int]*html.Node
	ids              map[*html.Node]int
	bytes, documents int
}

type DOMRequest struct {
	Op       string  `json:"op"`
	Nodes    []int   `json:"nodes"`
	Targets  []int   `json:"targets,omitempty"`
	Selector string  `json:"selector,omitempty"`
	Name     string  `json:"name,omitempty"`
	Value    *string `json:"value,omitempty"`
}

func NewDOM(ctx context.Context) *DOM {
	return &DOM{ctx: ctx, nodes: map[int]*html.Node{}, ids: map[*html.Node]int{}}
}
func (d *DOM) charge(bytes int) error {
	if bytes > 64<<20-d.bytes {
		return fmt.Errorf("HTML execution exceeds its 64 MiB allocation budget")
	}
	d.bytes += bytes
	return nil
}
func (d *DOM) register(root *html.Node) error {
	additional := []*html.Node{}
	err := walk(d.ctx, root, func(node *html.Node) error {
		if _, ok := d.ids[node]; ok {
			return nil
		}
		if len(d.nodes)+len(additional) >= maxNodes*4 {
			return fmt.Errorf("HTML execution exceeds 400000 nodes")
		}
		additional = append(additional, node)
		return nil
	})
	if err != nil {
		return err
	}
	for _, node := range additional {
		id := len(d.nodes) + 1
		d.ids[node] = id
		d.nodes[id] = node
	}
	return nil
}
func (d *DOM) handles(nodes []*html.Node) []int {
	result := make([]int, 0, len(nodes))
	for _, node := range nodes {
		result = append(result, d.ids[node])
	}
	return result
}
func (d *DOM) resolve(ids []int) ([]*html.Node, error) {
	nodes := make([]*html.Node, 0, len(ids))
	for _, id := range ids {
		node := d.nodes[id]
		if node == nil {
			return nil, fmt.Errorf("Invalid HTML node handle")
		}
		nodes = append(nodes, node)
	}
	return nodes, nil
}
func (d *DOM) fragment(input string) ([]*html.Node, error) {
	if err := d.charge(len(input)); err != nil {
		return nil, err
	}
	root, err := parseDOM(d.ctx, input)
	if err != nil {
		return nil, err
	}
	if err = d.register(root); err != nil {
		return nil, err
	}
	nodes := []*html.Node{}
	for child := root.FirstChild; child != nil; child = child.NextSibling {
		nodes = append(nodes, child)
	}
	return nodes, nil
}
func (d *DOM) compiler(nodes []*html.Node) *selectorCompiler {
	roots := []*html.Node{}
	for _, node := range nodes {
		for node.Parent != nil {
			node = node.Parent
		}
		roots = append(roots, node)
	}
	return &selectorCompiler{ctx: d.ctx, selectors: map[string]*queryPlan{}, roots: uniqueNodes(roots)}
}
func (d *DOM) clone(nodes []*html.Node) ([]*html.Node, error) {
	count, size := 0, 0
	for _, node := range nodes {
		if err := walk(d.ctx, node, func(current *html.Node) error {
			count++
			size += len(current.Data)
			for _, attribute := range current.Attr {
				size += len(attribute.Key) + len(attribute.Val)
			}
			return nil
		}); err != nil {
			return nil, err
		}
	}
	if count > maxNodes*4-len(d.nodes) {
		return nil, fmt.Errorf("HTML execution exceeds 400000 nodes")
	}
	if err := d.charge(size); err != nil {
		return nil, err
	}
	clones := (&goquery.Selection{Nodes: nodes}).Clone().Nodes
	for _, clone := range clones {
		if err := d.register(clone); err != nil {
			return nil, err
		}
	}
	return clones, nil
}

func (d *DOM) Execute(request DOMRequest) (any, error) {
	if err := d.ctx.Err(); err != nil {
		return nil, err
	}
	value := ""
	if request.Value != nil {
		value = *request.Value
	}
	if request.Op == "parse" {
		if d.documents >= 256 {
			return nil, fmt.Errorf("HTML execution exceeds 256 documents")
		}
		d.documents++
		if err := d.charge(len(value)); err != nil {
			return nil, err
		}
		root, err := parseDOM(d.ctx, value)
		if err != nil {
			return nil, err
		}
		if err = d.register(root); err != nil {
			return nil, err
		}
		return d.ids[root], nil
	}
	nodes, err := d.resolve(request.Nodes)
	if err != nil {
		return nil, err
	}
	targets, err := d.resolve(request.Targets)
	if err != nil {
		return nil, err
	}
	selected := &goquery.Selection{Nodes: nodes}
	var result *goquery.Selection
	switch request.Op {
	case "find", "filter", "parent", "parents", "closest", "children", "contents", "next", "prev", "siblings":
		compiler := d.compiler(nodes)
		defer compiler.close()
		plan, err := compiler.selector(request.Selector)
		if err != nil {
			return nil, err
		}
		switch request.Op {
		case "find":
			if plan == nil {
				return []int{}, nil
			}
			result = plan.find(selected)
		case "filter":
			if plan == nil {
				return []int{}, nil
			}
			result = selected.FilterMatcher(plan)
		case "parent":
			result = selected.Parent()
		case "parents":
			parents := []*html.Node{}
			for _, node := range nodes {
				for parent := node.Parent; parent != nil && parent.Type != html.DocumentNode; parent = parent.Parent {
					parents = append(parents, parent)
				}
			}
			result = &goquery.Selection{Nodes: parents}
		case "closest":
			if plan == nil {
				return []int{}, nil
			}
			result = selected.ClosestMatcher(plan)
		case "children":
			result = selected.Children()
		case "contents":
			result = selected.Contents()
		case "next":
			result = selected.Next()
		case "prev":
			result = selected.Prev()
		case "siblings":
			result = selected.Siblings()
		}
		if plan != nil && request.Op != "find" && request.Op != "filter" && request.Op != "closest" {
			result = result.FilterMatcher(plan)
		}
		if len(nodes) > 1 && len(result.Nodes) > 1 && (request.Op == "parents" || request.Op == "siblings") {
			result.Nodes = orderedNodes(result.Nodes)
			if request.Op == "parents" {
				for left, right := 0, len(result.Nodes)-1; left < right; left, right = left+1, right-1 {
					result.Nodes[left], result.Nodes[right] = result.Nodes[right], result.Nodes[left]
				}
			}
		}
		return d.handles(result.Nodes), d.ctx.Err()
	case "unique":
		return d.handles(selected.AddNodes(targets...).Nodes), nil
	case "clone":
		clones, err := d.clone(nodes)
		return d.handles(clones), err
	case "create":
		fragment, err := d.fragment(value)
		return d.handles(fragment), err
	case "text":
		buffer := &limitedBuffer{limit: MaxBytes}
		for _, node := range nodes {
			if err := walk(d.ctx, node, func(current *html.Node) error {
				if current.Type == html.TextNode {
					_, err := buffer.WriteString(current.Data)
					return err
				}
				return nil
			}); err != nil {
				return nil, err
			}
		}
		return buffer.String(), nil
	case "html", "outerHtml":
		if request.Op == "html" && (len(nodes) == 0 || nodes[0].Type != html.ElementNode && nodes[0].Type != html.DocumentNode) {
			return nil, nil
		}
		buffer := &limitedBuffer{limit: MaxBytes}
		if request.Op == "html" {
			for child := nodes[0].FirstChild; child != nil; child = child.NextSibling {
				if err := renderExtraction(d.ctx, buffer, child); err != nil {
					return nil, err
				}
			}
		} else {
			for _, node := range nodes {
				if err := renderExtraction(d.ctx, buffer, node); err != nil {
					return nil, err
				}
			}
		}
		return buffer.String(), nil
	case "attr":
		if len(nodes) == 0 {
			return nil, nil
		}
		if value, ok := selected.First().Attr(request.Name); ok {
			return value, nil
		}
		return nil, nil
	case "setAttr":
		if err := d.charge((len(value) + len(request.Name)) * len(nodes)); err != nil {
			return nil, err
		}
		selected.SetAttr(request.Name, value)
	case "removeAttr":
		selected.RemoveAttr(request.Name)
	case "remove":
		selected.Remove()
	case "empty":
		selected.Empty()
	case "setText":
		if err := d.charge(len(value) * len(nodes)); err != nil {
			return nil, err
		}
		if len(nodes) > maxNodes*4-len(d.nodes) {
			return nil, fmt.Errorf("HTML execution exceeds 400000 nodes")
		}
		for _, node := range nodes {
			if node.Type != html.ElementNode && node.Type != html.DocumentNode {
				continue
			}
			(&goquery.Selection{Nodes: []*html.Node{node}}).Empty()
			text := &html.Node{Type: html.TextNode, Data: value}
			node.AppendChild(text)
			if err := d.register(text); err != nil {
				return nil, err
			}
		}
	case "setHtml", "append", "prepend", "before", "after", "replaceWith":
		if request.Value != nil {
			targets, err = d.fragment(value)
			if err != nil {
				return nil, err
			}
		}
		for _, node := range nodes {
			parent := node
			if request.Op == "before" || request.Op == "after" || request.Op == "replaceWith" {
				parent = node.Parent
			}
			depth := 0
			for current := parent; current != nil && current.Type != html.DocumentNode; current = current.Parent {
				depth++
			}
			for _, target := range targets {
				if target == node || containsNode(target, node) {
					return nil, fmt.Errorf("Cannot insert an HTML ancestor into its descendant")
				}
				if depth+treeHeight(target) > maxDepth {
					return nil, fmt.Errorf("HTML exceeds its nesting limit")
				}
			}
		}
		for index, node := range nodes {
			content := targets
			if index < len(nodes)-1 {
				content, err = d.clone(targets)
				if err != nil {
					return nil, err
				}
			}
			for _, child := range content {
				if child == node || containsNode(child, node) {
					return nil, fmt.Errorf("Cannot insert an HTML ancestor into its descendant")
				}
			}
			current := &goquery.Selection{Nodes: []*html.Node{node}}
			switch request.Op {
			case "setHtml":
				current.Empty()
				current.AppendNodes(content...)
			case "append":
				current.AppendNodes(content...)
			case "prepend":
				current.PrependNodes(content...)
			case "before":
				current.BeforeNodes(content...)
			case "after":
				current.AfterNodes(content...)
			case "replaceWith":
				current.ReplaceWithNodes(content...)
			}
		}
	case "contains":
		return len(nodes) > 0 && len(targets) > 0 && containsNode(nodes[0], targets[0]), nil
	case "inspect":
		if len(nodes) != 1 {
			return nil, fmt.Errorf("Expected one HTML node")
		}
		node := nodes[0]
		kind := "tag"
		switch node.Type {
		case html.DocumentNode:
			kind = "root"
		case html.TextNode:
			kind = "text"
		case html.CommentNode:
			kind = "comment"
		case html.DoctypeNode:
			kind = "directive"
		case html.ElementNode:
			if node.Data == "script" || node.Data == "style" {
				kind = node.Data
			}
		}
		link := func(node *html.Node) any {
			if node == nil {
				return nil
			}
			return d.ids[node]
		}
		children := []*html.Node{}
		for child := node.FirstChild; child != nil; child = child.NextSibling {
			children = append(children, child)
		}
		info := map[string]any{"type": kind, "parent": link(node.Parent), "next": link(node.NextSibling), "prev": link(node.PrevSibling), "children": d.handles(children)}
		if node.Type == html.ElementNode {
			attrs := map[string]string{}
			for _, attribute := range node.Attr {
				attrs[attribute.Key] = attribute.Val
			}
			info["name"] = node.Data
			info["attribs"] = attrs
		} else if node.Type != html.DocumentNode {
			info["data"] = node.Data
			if node.Type == html.DoctypeNode {
				info["name"] = strings.ToLower(strings.Fields(node.Data)[0])
			}
		}
		return info, nil
	default:
		return nil, fmt.Errorf("Unknown HTML operation %q", request.Op)
	}
	return nil, d.ctx.Err()
}

func containsNode(container, contained *html.Node) bool {
	for parent := contained.Parent; parent != nil; parent = parent.Parent {
		if parent == container {
			return true
		}
	}
	return false
}

func treeHeight(node *html.Node) int {
	height := 1
	for child := node.FirstChild; child != nil; child = child.NextSibling {
		height = max(height, 1+treeHeight(child))
	}
	return height
}
