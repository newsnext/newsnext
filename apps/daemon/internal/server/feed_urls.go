package server

import (
	"context"
	"fmt"
	"net/url"
	"strings"

	whatwg "github.com/nlnwa/whatwg-url/url"
)

func encodeFeedURLComponent(value string) string {
	return strings.NewReplacer("+", "%20", "%21", "!", "%27", "'", "%28", "(", "%29", ")", "%2A", "*").Replace(url.QueryEscape(value))
}

func resolveFeedURL(value, base string) (string, error) {
	parsed, err := whatwg.ParseRef(base, value)
	if err != nil {
		return "", fmt.Errorf("Invalid URL")
	}
	return parsed.Href(false), nil
}

func resolveFeedEntityURLs(entity Object, base string, keys ...string) error {
	for _, key := range keys {
		if value, ok := entity[key].(string); ok && value != "" {
			resolved, err := resolveFeedURL(value, base)
			if err != nil {
				return err
			}
			entity[key] = resolved
		}
	}
	return nil
}

func resolveFeedInformationURLs(value Object, base string) error {
	if err := resolveFeedEntityURLs(value, base, "url", "icon"); err != nil {
		return err
	}
	for _, part := range array(value["title"]) {
		if entity, ok := part.(map[string]any); ok {
			if err := resolveFeedEntityURLs(entity, base, "url", "icon"); err != nil {
				return err
			}
		}
	}
	var resolveInfo func(any) error
	resolveInfo = func(entry any) error {
		if entries, ok := entry.([]any); ok {
			for _, entry := range entries {
				if err := resolveInfo(entry); err != nil {
					return err
				}
			}
		} else if entity, ok := entry.(map[string]any); ok {
			if _, named := entity["name"]; named {
				return resolveFeedEntityURLs(entity, base, "url", "icon")
			}
		}
		return nil
	}
	for _, entry := range object(value["info"]) {
		if err := resolveInfo(entry); err != nil {
			return err
		}
	}
	return nil
}

func resolveFeedOutputURLs(ctx context.Context, output Object, base string) error {
	if metadata, present := output["metadata"].(map[string]any); present {
		if err := resolveFeedInformationURLs(metadata, base); err != nil {
			return err
		}
	}
	for _, value := range array(output["items"]) {
		if err := ctx.Err(); err != nil {
			return err
		}
		item := object(value)
		if err := resolveFeedInformationURLs(item, base); err != nil {
			return err
		}
		if err := resolveFeedEntityURLs(object(item["mark"]), base, "src"); err != nil {
			return err
		}
		content := object(item["content"])
		if err := resolveFeedEntityURLs(content, base, "thumbnail"); err != nil {
			return err
		}
		if pictures, present := content["pictures"]; present {
			if values, list := pictures.([]any); list {
				resolved := make([]any, len(values))
				for index, value := range values {
					url, err := resolveFeedURL(text(value), base)
					if err != nil {
						return err
					}
					resolved[index] = url
				}
				content["pictures"] = resolved
			} else {
				url, err := resolveFeedURL(text(pictures), base)
				if err != nil {
					return err
				}
				content["pictures"] = url
			}
		}
	}
	return nil
}
