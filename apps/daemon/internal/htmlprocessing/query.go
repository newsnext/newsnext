package htmlprocessing

import (
	"context"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/MoeForge/moego/regexp"
	"github.com/PuerkitoBio/goquery"
	"github.com/andybalholm/cascadia"
	"golang.org/x/net/html"
)

type queryGroup struct {
	match    cascadia.Selector
	relative bool
	position string
	index    int
}
type queryPlan struct{ groups []queryGroup }

func (p *queryPlan) Match(node *html.Node) bool {
	for _, group := range p.groups {
		if group.match(node) && len(group.positions([]*html.Node{node})) > 0 {
			return true
		}
	}
	return false
}
func (p *queryPlan) Filter(nodes []*html.Node) []*html.Node {
	result := []*html.Node{}
	for _, group := range p.groups {
		result = append(result, group.positions(group.match.Filter(nodes))...)
	}
	membership := map[*html.Node]bool{}
	for _, node := range result {
		membership[node] = true
	}
	result = nil
	for _, node := range nodes {
		if membership[node] {
			result = append(result, node)
		}
	}
	return result
}
func (p *queryPlan) MatchAll(root *html.Node) []*html.Node {
	result := []*html.Node{}
	for _, group := range p.groups {
		result = append(result, group.positions(group.match.MatchAll(root))...)
	}
	return orderedNodes(result)
}
func (p *queryPlan) find(scope *goquery.Selection) *goquery.Selection {
	result := []*html.Node{}
	for _, group := range p.groups {
		found := []*html.Node{}
		for _, root := range scope.Nodes {
			selected := func() []*html.Node {
				if group.relative && root.Type == html.ElementNode {
					parent := root.Parent
					root.Parent = &html.Node{Type: html.DocumentNode}
					defer func() { root.Parent = parent }()
				}
				if group.relative && root.Type == html.DocumentNode {
					return nil
				}
				values := []*html.Node{}
				for child := root.FirstChild; child != nil; child = child.NextSibling {
					if child.Type == html.ElementNode {
						values = append(values, group.match.MatchAll(child)...)
					}
				}
				return values
			}()
			found = append(found, selected...)
		}
		result = append(result, group.positions(uniqueNodes(found))...)
	}
	if len(p.groups) == 1 && len(scope.Nodes) == 1 {
		return &goquery.Selection{Nodes: uniqueNodes(result)}
	}
	return &goquery.Selection{Nodes: orderedNodes(result)}
}
func (g queryGroup) positions(nodes []*html.Node) []*html.Node {
	index := g.index
	if index < 0 {
		index += len(nodes)
	}
	switch g.position {
	case "first":
		if len(nodes) > 0 {
			return nodes[:1]
		}
		return nil
	case "last":
		if len(nodes) > 0 {
			return nodes[len(nodes)-1:]
		}
		return nil
	case "eq":
		if g.index < 0 && g.index <= -len(nodes) {
			return nil
		}
		if index >= 0 && index < len(nodes) {
			return nodes[index : index+1]
		}
		return nil
	case "gt":
		start := g.index + 1
		if start < 0 {
			start += len(nodes)
		}
		start = max(0, min(start, len(nodes)))
		return nodes[start:]
	case "lt", "even", "odd":
		if g.position == "lt" && g.index < 0 {
			return nodes
		}
		result := []*html.Node{}
		for offset, node := range nodes {
			if g.position == "lt" && offset < index || g.position == "gt" && offset > index || g.position == "even" && offset%2 == 0 || g.position == "odd" && offset%2 == 1 {
				result = append(result, node)
			}
		}
		return result
	}
	return nodes
}
func uniqueNodes(nodes []*html.Node) []*html.Node {
	seen := map[*html.Node]bool{}
	result := []*html.Node{}
	for _, node := range nodes {
		if !seen[node] {
			seen[node] = true
			result = append(result, node)
		}
	}
	return result
}

// Split groups and functional pseudos without interpreting quoted CSS strings.
func cssParts(input string, separator byte) ([]string, error) {
	start, depth, brackets := 0, 0, 0
	var quote byte
	escaped := false
	result := []string{}
	for index := 0; index < len(input); index++ {
		character := input[index]
		if escaped {
			escaped = false
			continue
		}
		if character == '\\' {
			escaped = true
			continue
		}
		if quote != 0 {
			if character == quote {
				quote = 0
			}
			continue
		}
		if character == '\'' || character == '"' {
			quote = character
			continue
		}
		switch character {
		case '[':
			brackets++
		case ']':
			brackets--
		case '(':
			if brackets == 0 {
				depth++
			}
		case ')':
			if brackets == 0 {
				depth--
			}
		}
		if character == separator && depth == 0 && brackets == 0 {
			result = append(result, input[start:index])
			start = index + 1
		}
		if depth < 0 || brackets < 0 {
			return nil, fmt.Errorf("Invalid HTML selector")
		}
	}
	if depth != 0 || brackets != 0 || quote != 0 || escaped {
		return nil, fmt.Errorf("Invalid HTML selector")
	}
	return append(result, input[start:]), nil
}

var positionPattern = regexp.MustCompile(`(?i):(first|last|even|odd)$|:(eq|lt|gt)\(\s*(-?\d+)\s*\)$`)

func (c *selectorCompiler) selector(input string) (*queryPlan, error) {
	if input == "" {
		return nil, nil
	}
	if len(input) > 4000 {
		return nil, fmt.Errorf("HTML selector exceeds 4000 bytes")
	}
	if cached, ok := c.selectors[input]; ok {
		return cached, nil
	}
	if c.depth > 32 {
		return nil, fmt.Errorf("HTML selector exceeds its nesting limit")
	}
	c.depth++
	defer func() { c.depth-- }()
	parts, err := cssParts(input, ',')
	if err != nil {
		return nil, err
	}
	plan := &queryPlan{}
	for _, part := range parts {
		part = strings.TrimSpace(part)
		if part == "" {
			return nil, fmt.Errorf("Invalid HTML selector")
		}
		group := queryGroup{}
		if match := positionPattern.FindStringSubmatchIndex(part); match != nil && !cssEscaped(part, match[0]) {
			if match[2] >= 0 {
				group.position = strings.ToLower(part[match[2]:match[3]])
			} else {
				group.position = strings.ToLower(part[match[4]:match[5]])
				group.index, _ = strconv.Atoi(part[match[6]:match[7]])
			}
			part = part[:match[0]]
			if part == "" {
				part = "*"
			}
		}
		if strings.HasPrefix(part, ">") {
			group.relative = true
			part = ":root " + part
		}
		rewritten, err := c.pseudos(part)
		if err != nil {
			return nil, err
		}
		compiled, err := cascadia.Compile(rewritten)
		if err != nil {
			return nil, fmt.Errorf("Invalid or unsupported HTML selector %q: %w", input, err)
		}
		group.match = compiled
		plan.groups = append(plan.groups, group)
	}
	c.selectors[input] = plan
	return plan, nil
}

func (c *selectorCompiler) pseudos(input string) (string, error) {
	var output strings.Builder
	var quote byte
	brackets := 0
	for index := 0; index < len(input); {
		character := input[index]
		if character == '\\' && index+1 < len(input) {
			output.WriteString(input[index : index+2])
			index += 2
			continue
		}
		if quote != 0 {
			output.WriteByte(character)
			if character == quote {
				quote = 0
			}
			index++
			continue
		}
		if character == '\'' || character == '"' {
			quote = character
		}
		if character == '[' {
			brackets++
		}
		if character == ']' {
			brackets--
		}
		if character != ':' || brackets != 0 {
			output.WriteByte(character)
			index++
			continue
		}
		end := index + 1
		for end < len(input) && (input[end] >= 'a' && input[end] <= 'z' || input[end] >= 'A' && input[end] <= 'Z') {
			end++
		}
		name := strings.ToLower(input[index+1 : end])
		if name == "haschild" || name == "containsown" || name == "matchesown" {
			return "", fmt.Errorf("Unsupported HTML pseudo-class :%s", name)
		}
		if name != "has" && name != "contains" && name != "icontains" && name != "matches" && name != "is" && name != "where" {
			output.WriteByte(character)
			index++
			continue
		}
		if end >= len(input) || input[end] != '(' {
			return "", fmt.Errorf("Invalid HTML pseudo-class :%s", name)
		}
		closing := end + 1
		depth := 1
		var innerQuote byte
		for ; closing < len(input); closing++ {
			value := input[closing]
			if value == '\\' {
				closing++
				continue
			}
			if innerQuote != 0 {
				if value == innerQuote {
					innerQuote = 0
				}
				continue
			}
			if value == '\'' || value == '"' {
				innerQuote = value
				continue
			}
			if value == '(' {
				depth++
			}
			if value == ')' {
				depth--
				if depth == 0 {
					break
				}
			}
		}
		if closing >= len(input) {
			return "", fmt.Errorf("Unclosed HTML pseudo-class")
		}
		argument := input[end+1 : closing]
		var predicate func(*html.Node) bool
		if name == "contains" || name == "icontains" {
			needle := strings.TrimSpace(argument)
			if len(needle) >= 2 && (needle[0] == '\'' && needle[len(needle)-1] == '\'' || needle[0] == '"' && needle[len(needle)-1] == '"') {
				needle = needle[1 : len(needle)-1]
			}
			needle = cssUnescape(needle)
			predicate = func(node *html.Node) bool {
				text := nodeText(node)
				if name == "icontains" {
					return strings.Contains(strings.ToLower(text), strings.ToLower(needle))
				}
				return strings.Contains(text, needle)
			}
		} else {
			inner, err := c.selector(argument)
			if err != nil {
				return "", err
			}
			if inner == nil {
				return "", fmt.Errorf("Empty HTML pseudo-class")
			}
			if name != "has" {
				for _, group := range inner.groups {
					if group.position != "" {
						return "", fmt.Errorf("Positional selectors inside :%s are unsupported", name)
					}
				}
			}
			predicate = func(node *html.Node) bool {
				if name == "has" {
					return inner.find(&goquery.Selection{Nodes: []*html.Node{node}}).Length() > 0
				}
				return inner.Match(node)
			}
		}
		if c.attributes == nil {
			c.attributes = map[string]bool{}
			for _, root := range c.roots {
				if err := walk(c.ctx, root, func(node *html.Node) error {
					for _, attribute := range node.Attr {
						c.attributes[attribute.Key] = true
					}
					return nil
				}); err != nil {
					return "", err
				}
			}
		}
		markerIndex := len(c.markers)
		marker := fmt.Sprintf("data-newsnext-selector-%d", markerIndex)
		for c.attributes[marker] {
			markerIndex++
			marker = fmt.Sprintf("data-newsnext-selector-%d", markerIndex)
		}
		c.attributes[marker] = true
		c.markers = append(c.markers, marker)
		for _, root := range c.roots {
			if err := walk(c.ctx, root, func(node *html.Node) error {
				if node.Type == html.ElementNode && predicate(node) {
					c.annotations++
					if c.annotations > maxNodes*4 {
						return fmt.Errorf("HTML selectors exceed their annotation limit")
					}
					node.Attr = append(node.Attr, html.Attribute{Key: marker, Namespace: "newsnext:selector"})
				}
				return nil
			}); err != nil {
				return "", err
			}
		}
		output.WriteString("[" + marker + "]")
		index = closing + 1
	}
	return output.String(), nil
}

func (c *selectorCompiler) close() {
	markers := map[string]bool{}
	for _, marker := range c.markers {
		markers[marker] = true
	}
	if len(markers) == 0 {
		return
	}
	for _, root := range c.roots {
		_ = walk(context.Background(), root, func(node *html.Node) error {
			attributes := node.Attr[:0]
			for _, attribute := range node.Attr {
				if attribute.Namespace != "newsnext:selector" || !markers[attribute.Key] {
					attributes = append(attributes, attribute)
				}
			}
			node.Attr = attributes
			return nil
		})
	}
}

func nodeText(node *html.Node) string {
	var output strings.Builder
	var visit func(*html.Node)
	visit = func(current *html.Node) {
		if current.Type == html.TextNode {
			output.WriteString(current.Data)
		}
		for child := current.FirstChild; child != nil; child = child.NextSibling {
			visit(child)
		}
	}
	visit(node)
	return output.String()
}

func orderedNodes(nodes []*html.Node) []*html.Node {
	nodes = uniqueNodes(nodes)
	if len(nodes) < 2 {
		return nodes
	}
	roots := []*html.Node{}
	for _, node := range nodes {
		for node.Parent != nil {
			node = node.Parent
		}
		roots = append(roots, node)
	}
	order := map[*html.Node]int{}
	index := 0
	var visit func(*html.Node)
	visit = func(node *html.Node) {
		order[node] = index
		index++
		for child := node.FirstChild; child != nil; child = child.NextSibling {
			visit(child)
		}
	}
	for _, root := range uniqueNodes(roots) {
		visit(root)
	}
	sort.SliceStable(nodes, func(left, right int) bool { return order[nodes[left]] < order[nodes[right]] })
	return nodes
}

func cssUnescape(input string) string {
	var output strings.Builder
	for index := 0; index < len(input); {
		if input[index] != '\\' || index+1 == len(input) {
			output.WriteByte(input[index])
			index++
			continue
		}
		index++
		start := index
		for index < len(input) && index-start < 6 && (input[index] >= '0' && input[index] <= '9' || input[index] >= 'a' && input[index] <= 'f' || input[index] >= 'A' && input[index] <= 'F') {
			index++
		}
		if index > start {
			value, _ := strconv.ParseInt(input[start:index], 16, 32)
			if value == 0 || value > utf8.MaxRune || value >= 0xd800 && value <= 0xdfff {
				value = utf8.RuneError
			}
			output.WriteRune(rune(value))
			if index < len(input) && strings.ContainsRune(" \t\r\n\f", rune(input[index])) {
				index++
			}
		} else {
			output.WriteByte(input[index])
			index++
		}
	}
	return output.String()
}

func cssEscaped(input string, index int) bool {
	count := 0
	for index > 0 && input[index-1] == '\\' {
		count++
		index--
	}
	return count%2 == 1
}
