package server

import (
	"errors"
	"net/url"
	"strings"

	whatwg "github.com/nationallibraryofnorway/whatwg-url/url"
)

func encodeFeedURLComponent(value string) string {
	return strings.NewReplacer("+", "%20", "%21", "!", "%27", "'", "%28", "(", "%29", ")", "%2A", "*").Replace(url.QueryEscape(value))
}

// Only declared Source metadata uses this conversion. Collected/custom results stay literal.
func resolveSourceMetadataURLs(metadata, source Object) error {
	base, _ := source["baseUrl"].(string)
	resolve := func(entity Object) error {
		for _, key := range []string{"url", "icon"} {
			value, ok := entity[key].(string)
			if !ok || !strings.HasPrefix(value, "/") {
				continue
			}
			if base == "" {
				return errors.New("A URL beginning with '/' requires source.baseUrl")
			}
			parsed, err := whatwg.ParseRef(base, value)
			if err != nil {
				return errors.New("Invalid Source URL")
			}
			entity[key] = parsed.Href(false)
		}
		return nil
	}
	if err := resolve(metadata); err != nil {
		return err
	}
	var entity func(any) error
	entity = func(value any) error {
		if values, ok := value.([]any); ok {
			for _, value := range values {
				if err := entity(value); err != nil {
					return err
				}
			}
		} else if value, ok := value.(map[string]any); ok {
			if _, named := value["name"]; named {
				return resolve(value)
			}
		}
		return nil
	}
	if err := entity(metadata["title"]); err != nil {
		return err
	}
	for _, value := range object(metadata["info"]) {
		if err := entity(value); err != nil {
			return err
		}
	}
	return nil
}
