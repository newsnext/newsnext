package server

import (
	"errors"
	"maps"
	"net/url"
	"strings"

	whatwg "github.com/nationallibraryofnorway/whatwg-url/url"
)

func encodeFeedURLComponent(value string) string {
	return strings.NewReplacer("+", "%20", "%21", "!", "%27", "'", "%28", "(", "%29", ")", "%2A", "*").Replace(url.QueryEscape(value))
}

// Parse the configured base at most once for a response. Never share mutable
// URL state between concurrent executions of a compiled loader.
type sourceURLs struct {
	base   string
	parsed *whatwg.Url
}

func resolveSourceURL(value, baseURL string) (string, error) {
	urls := sourceURLs{base: baseURL}
	return urls.resolve(value)
}

func (u *sourceURLs) resolve(value string) (string, error) {
	if !strings.HasPrefix(value, "/") {
		return value, nil
	}
	if u.base == "" {
		return "", errors.New("A URL beginning with '/' requires source.baseUrl")
	}
	if u.parsed == nil {
		base, err := whatwg.Parse(u.base)
		if err != nil {
			return "", errors.New("Invalid Source URL")
		}
		u.parsed = base
	}
	parsed, err := u.parsed.Parse(value)
	if err != nil {
		return "", errors.New("Invalid Source URL")
	}
	return parsed.Href(false), nil
}

// A selected list or entity may still belong to the JSON document or a shared
// JMESPath literal. Replace the projected value without editing that input.
func (u *sourceURLs) field(value any, entity bool) (any, error) {
	switch value := value.(type) {
	case []any:
		if entity && len(value) == 1 {
			if _, plainText := value[0].(string); plainText {
				return value, nil
			}
		}
		result := make([]any, len(value))
		for i, entry := range value {
			next, err := u.field(entry, entity)
			if err != nil {
				return nil, err
			}
			result[i] = next
		}
		return result, nil
	case Object:
		if entity && feedTruthy(value["name"]) && (value["url"] != nil || value["icon"] != nil) {
			resolved := maps.Clone(value)
			if err := u.links(resolved, "url", "icon"); err != nil {
				return nil, err
			}
			return resolved, nil
		}
	case string:
		if !entity {
			return u.resolve(value)
		}
	}
	return value, nil
}

func (u *sourceURLs) links(fields Object, keys ...string) error {
	for _, key := range keys {
		if value, ok := fields[key]; ok {
			if s, ok := value.(string); ok && !strings.HasPrefix(s, "/") {
				continue
			}
			next, err := u.field(value, false)
			if err != nil {
				return err
			}
			fields[key] = next
		}
	}
	return nil
}

func resolveSourceMetadataURLs(metadata, source Object) error {
	urls := sourceURLs{base: text(source["baseUrl"])}
	return urls.complete(metadata)
}

// Complete only declared URL fields, never arbitrary custom output or opaque IDs.
func (u *sourceURLs) complete(fields Object) error {
	if err := u.links(fields, "url", "icon"); err != nil {
		return err
	}
	if mark, ok := fields["mark"].(Object); ok {
		if err := u.links(mark, "src"); err != nil {
			return err
		}
	}
	if content, ok := fields["content"].(Object); ok {
		if err := u.links(content, "thumbnail", "pictures"); err != nil {
			return err
		}
	}
	if title, ok := fields["title"]; ok {
		resolved, err := u.field(title, true)
		if err != nil {
			return err
		}
		fields["title"] = resolved
	}
	info, _ := fields["info"].(Object)
	for key, value := range info {
		resolved, err := u.field(value, true)
		if err != nil {
			return err
		}
		info[key] = resolved
	}
	return nil
}
