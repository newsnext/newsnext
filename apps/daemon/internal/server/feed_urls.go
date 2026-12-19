package server

import (
	"errors"
	"net/url"
	"strings"

	whatwg "github.com/nationallibraryofnorway/whatwg-url/url"
)

var feedURLComponentEscapes = strings.NewReplacer("+", "%20", "%21", "!", "%27", "'", "%28", "(", "%29", ")", "%2A", "*")

func encodeFeedURLComponent(value string) string {
	return feedURLComponentEscapes.Replace(url.QueryEscape(value))
}

// Parse the configured base at most once for a response. Never share mutable
// URL state between concurrent executions of a compiled loader.
type sourceURLs struct {
	base   string
	parsed *whatwg.Url
}

func resolveSourceURL(value, baseURL string) (string, error) {
	if !strings.HasPrefix(value, "/") {
		return value, nil
	}
	urls := sourceURLs{base: baseURL}
	return urls.resolveRelative(value)
}

func (u *sourceURLs) resolveRelative(value string) (string, error) {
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

// Each projection owns its containers, even when two fields select the same path.
func (u *sourceURLs) entities(value any) error {
	switch v := value.(type) {
	case []any:
		for _, entry := range v {
			if err := u.entities(entry); err != nil {
				return err
			}
		}
	case Object:
		if feedTruthy(v["name"]) {
			return u.links(v, "url", "icon")
		}
	}
	return nil
}

func (u *sourceURLs) link(value any) (any, error) {
	switch v := value.(type) {
	case string:
		if strings.HasPrefix(v, "/") {
			return u.resolveRelative(v)
		}
	case []any:
		for i, entry := range v {
			next, err := u.link(entry)
			if err != nil {
				return nil, err
			}
			v[i] = next
		}
	}
	return value, nil
}

func (u *sourceURLs) links(fields Object, keys ...string) error {
	for _, key := range keys {
		if value, ok := fields[key]; ok {
			next, err := u.link(value)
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
	if err := u.entities(fields["title"]); err != nil {
		return err
	}
	info, _ := fields["info"].(Object)
	for _, value := range info {
		if err := u.entities(value); err != nil {
			return err
		}
	}
	return nil
}
