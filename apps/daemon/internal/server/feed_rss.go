package server

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"html"
	"io"
	"regexp"
	"sort"
	"strings"
	"unicode/utf16"

	whatwg "github.com/nlnwa/whatwg-url/url"
	xhtml "golang.org/x/net/html"
)

var rssHTMLReference = regexp.MustCompile(`&(?:#[xX][0-9a-fA-F]+|#[0-9]+|[A-Za-z][A-Za-z0-9]+);`)

func rssDecodeHTML(value string) string {
	return rssHTMLReference.ReplaceAllStringFunc(value, func(reference string) string {
		decoded := html.UnescapeString(reference)
		if strings.HasSuffix(decoded, ";") && decoded != ";" {
			return reference
		}
		return decoded
	})
}

func rssString(value any) string {
	return strings.TrimFunc(text(value), feedWhitespace)
}

func rssXMLText(value any) string {
	if record, ok := value.(map[string]any); ok {
		value = record["#text"]
	}
	return strings.TrimFunc(rssDecodeHTML(text(value)), feedWhitespace)
}

func rssXMLLink(value any) string {
	values, list := value.([]any)
	if !list {
		values = []any{value}
	}
	for _, value := range values {
		if link, ok := value.(map[string]any); ok {
			if link["@rel"] == "self" {
				continue
			}
			value = link["@href"]
			if value == nil {
				value = link["#text"]
			}
		}
		if url := rssString(value); url != "" {
			return url
		}
	}
	return ""
}

func rssFallbackURL(home, identifier string) string {
	if home == "" || identifier == "" {
		return home
	}
	home, _, _ = strings.Cut(home, "#")
	return home + "#guid=" + encodeFeedURLComponent(identifier)
}

func rssFirst(values ...any) any {
	for _, value := range values {
		if value != nil {
			return value
		}
	}
	return nil
}

type rssParsedItem struct {
	item    Object
	updated *int64
}

func rssParsedFeed(items []rssParsedItem, metadata Object) Object {
	ordered := true
	for index, item := range items {
		if item.updated == nil || (index > 0 && *item.updated > *items[index-1].updated) {
			ordered = false
			break
		}
	}
	if ordered {
		sort.SliceStable(items, func(left, right int) bool {
			return number(items[left].item["publishedAt"]) > number(items[right].item["publishedAt"])
		})
	}
	values := make([]any, len(items))
	for index, item := range items {
		values[index] = item.item
	}
	return Object{"items": values, "metadata": metadata}
}

func parseXMLRSS(ctx context.Context, source string) (Object, error) {
	value, err := parseXMLContext(ctx, source)
	if err != nil {
		return nil, err
	}
	root := object(value)
	channel := root["feed"]
	if rss, ok := root["rss"].(map[string]any); ok {
		channel = rss["channel"]
	}
	if channels, list := channel.([]any); list && len(channels) > 0 {
		channel = channels[0]
	}
	feed, ok := channel.(map[string]any)
	if !ok {
		return nil, nil
	}
	home := rssXMLLink(feed["link"])
	input := rssFirst(feed["item"], feed["entry"])
	items, list := input.([]any)
	if !list {
		items = nil
		if feedTruthy(input) {
			items = []any{input}
		}
	}
	parsed := []rssParsedItem{}
	for _, value := range items {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		entry, record := value.(map[string]any)
		if !record {
			continue
		}
		title := rssXMLText(entry["title"])
		url := rssXMLLink(entry["link"])
		if url == "" {
			url = rssFallbackURL(home, rssXMLText(rssFirst(entry["guid"], entry["id"])))
		}
		if title == "" || url == "" {
			continue
		}
		updated := rssTimestamp(entry["updated"])
		item := Object{"title": title, "url": url}
		published := rssTimestamp(rssFirst(entry["published"], entry["pubDate"], entry["created"]))
		if published == nil {
			published = updated
		}
		if published != nil {
			item["publishedAt"] = *published
		}
		authors, list := entry["author"].([]any)
		if !list {
			authors = []any{rssFirst(entry["author"], entry["creator"], entry["dc:creator"])}
		}
		entities := make([]any, len(authors))
		for index, author := range authors {
			name, url := rssXMLText(author), ""
			if author, record := author.(map[string]any); record {
				if value := rssXMLText(author["name"]); value != "" {
					name = value
				}
				url = rssXMLLink(rssFirst(author["uri"], author["url"]))
			}
			entities[index] = Object{"name": name, "url": url}
		}
		item["info"] = Object{"author": entities}
		body := rssXMLText(entry["content:encoded"])
		if body == "" {
			body = rssXMLText(rssFirst(entry["summary"], entry["description"], entry["content"]))
		}
		if body != "" {
			item["content"] = Object{"html": body}
		}
		parsed = append(parsed, rssParsedItem{item, updated})
	}
	metadata := Object{}
	image := feed["image"]
	if values, list := image.([]any); list && len(values) > 0 {
		image = values[0]
	}
	for key, value := range map[string]string{"title": rssXMLText(feed["title"]), "description": rssXMLText(rssFirst(feed["description"], feed["subtitle"])), "url": home, "icon": rssXMLText(object(image)["url"])} {
		if value != "" {
			metadata[key] = value
		}
	}
	return rssParsedFeed(parsed, metadata), nil
}

func rssDerivedTitle(value string) string {
	var result strings.Builder
	space := false
	for _, character := range value {
		if feedWhitespace(character) {
			space = result.Len() > 0
			continue
		}
		if space {
			result.WriteByte(' ')
			space = false
		}
		result.WriteRune(character)
	}
	title := result.String()
	units := utf16.Encode([]rune(title))
	if len(units) > 200 {
		end := 199
		if units[end-1] >= 0xd800 && units[end-1] <= 0xdbff {
			end--
		}
		return strings.TrimRightFunc(string(utf16.Decode(units[:end])), feedWhitespace) + "…"
	}
	return title
}

type feedContextReader struct {
	context context.Context
	reader  io.Reader
}

func (r feedContextReader) Read(buffer []byte) (int, error) {
	if err := r.context.Err(); err != nil {
		return 0, err
	}
	return r.reader.Read(buffer)
}

func rssHTMLText(ctx context.Context, value string) (string, error) {
	root, err := xhtml.Parse(feedContextReader{ctx, strings.NewReader(value)})
	if err != nil {
		return "", err
	}
	var text strings.Builder
	for node := root; node != nil; {
		if err := ctx.Err(); err != nil {
			return "", err
		}
		if node.Type == xhtml.TextNode {
			text.WriteString(node.Data)
		}
		if node.FirstChild != nil {
			node = node.FirstChild
			continue
		}
		for node != nil && node.NextSibling == nil {
			node = node.Parent
		}
		if node != nil {
			node = node.NextSibling
		}
	}
	return text.String(), nil
}

func parseJSONRSS(ctx context.Context, source []byte) (Object, error) {
	var feed Object
	decoder := json.NewDecoder(feedContextReader{ctx, bytes.NewReader(source)})
	decoder.UseNumber()
	if decoder.Decode(&feed) != nil || (rssString(feed["version"]) != "https://jsonfeed.org/version/1" && rssString(feed["version"]) != "https://jsonfeed.org/version/1.1") || rssString(feed["title"]) == "" {
		return nil, nil
	}
	var extra any
	if decoder.Decode(&extra) != io.EOF {
		return nil, nil
	}
	items, list := feed["items"].([]any)
	if !list {
		return nil, nil
	}
	home := rssString(feed["home_page_url"])
	parsed := []rssParsedItem{}
	for _, value := range items {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		entry, record := value.(map[string]any)
		if !record {
			continue
		}
		title := rssString(entry["title"])
		if title == "" {
			body := rssString(entry["summary"])
			if body == "" {
				body = rssString(entry["content_text"])
			}
			if body == "" {
				var err error
				body, err = rssHTMLText(ctx, rssString(entry["content_html"]))
				if err != nil {
					return nil, err
				}
			}
			title = rssDerivedTitle(body)
		}
		url := rssString(entry["url"])
		if url == "" {
			url = rssString(entry["external_url"])
		}
		if url == "" {
			if parsed, err := whatwg.Parse(rssString(entry["id"])); err == nil && (parsed.Scheme() == "http" || parsed.Scheme() == "https") {
				url = parsed.Href(false)
			}
		}
		if url == "" {
			url = rssFallbackURL(home, rssString(entry["id"]))
		}
		if title == "" || url == "" {
			continue
		}
		item := Object{"title": title, "url": url}
		updated := rssTimestamp(entry["date_modified"])
		published := rssTimestamp(entry["date_published"])
		if published == nil {
			published = updated
		}
		if published != nil {
			item["publishedAt"] = *published
		}
		authors, list := entry["authors"].([]any)
		if !list {
			authors = []any{entry["author"]}
		}
		entities := []any{}
		for _, value := range authors {
			if author, record := value.(map[string]any); record {
				entities = append(entities, Object{"name": rssString(author["name"]), "url": rssString(author["url"]), "icon": rssString(author["avatar"])})
			}
		}
		item["info"] = Object{"author": entities}
		content := Object{}
		if body := rssString(entry["content_html"]); body != "" {
			content["html"] = body
		} else if body := rssString(entry["summary"]); body != "" {
			content["text"] = body
		} else if body := rssString(entry["content_text"]); body != "" {
			content["text"] = body
		}
		image := rssString(entry["image"])
		if image == "" {
			image = rssString(entry["banner_image"])
		}
		if image != "" {
			content["pictures"] = image
		}
		if len(content) > 0 {
			item["content"] = content
		}
		parsed = append(parsed, rssParsedItem{item, updated})
	}
	icon := rssString(feed["icon"])
	if icon == "" {
		icon = rssString(feed["favicon"])
	}
	return rssParsedFeed(parsed, Object{"title": rssString(feed["title"]), "url": home, "icon": icon, "description": rssString(feed["description"])}), nil
}

func sourceFetchResponse(ctx context.Context, method string, response json.RawMessage) (json.RawMessage, error) {
	if method != "source.fetchRss" {
		return response, nil
	}
	var envelope Object
	if err := json.Unmarshal(response, &envelope); err != nil {
		return nil, err
	}
	if status := number(envelope["status"]); status < 200 || status >= 300 {
		return response, nil
	}
	body, err := base64.StdEncoding.DecodeString(text(envelope["body"]))
	if err != nil {
		return nil, err
	}
	result, _ := parseRSS(ctx, body)
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	envelope["body"] = ""
	envelope["feed"] = result
	return json.Marshal(envelope)
}

func parseRSS(ctx context.Context, source []byte) (any, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if len(source) > 16<<20 {
		return nil, fmt.Errorf("RSS feed exceeds 16 MiB")
	}
	trimmed := bytes.TrimLeftFunc(source, feedWhitespace)
	var result Object
	var err error
	if len(trimmed) > 0 && trimmed[0] == '{' {
		result, err = parseJSONRSS(ctx, trimmed)
	} else {
		result, err = parseXMLRSS(ctx, string(source))
	}
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	if err != nil || result == nil {
		return nil, nil
	}
	return result, nil
}
