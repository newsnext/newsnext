package server

import (
	"context"
	"errors"
	"sort"
)

func withoutEmptyFeedValues(value Object) Object {
	result := Object{}
	for key, entry := range value {
		if entry != nil && entry != "" {
			result[key] = entry
		}
	}
	return result
}

func emptyFeedEntity(value Object) bool {
	if _, named := value["name"]; named {
		return false
	}
	for key := range value {
		if key != "id" && key != "icon" && key != "url" {
			return false
		}
	}
	return true
}

func normalizeFeedInformation(value Object) Object {
	result := withoutEmptyFeedValues(value)
	if title, ok := result["title"].(string); ok {
		result["title"] = []any{title}
	}
	if title, ok := result["title"].([]any); ok && len(title) > 0 {
		parts := []any{}
		for _, part := range title {
			if part == nil || part == "" {
				continue
			}
			if entity, ok := part.(map[string]any); ok {
				part = withoutEmptyFeedValues(entity)
				if emptyFeedEntity(part.(map[string]any)) {
					continue
				}
			}
			parts = append(parts, part)
		}
		delete(result, "title")
		if len(parts) > 0 {
			result["title"] = parts
		}
	}
	var normalize func(any) any
	normalize = func(entry any) any {
		if entries, ok := entry.([]any); ok {
			result := []any{}
			for _, entry := range entries {
				if value := normalize(entry); value != nil {
					result = append(result, value)
				}
			}
			return result
		}
		if value, ok := entry.(map[string]any); ok {
			fact := withoutEmptyFeedValues(value)
			if _, scalar := value["value"]; scalar {
				if value["text"] == "" {
					fact["text"] = ""
				}
				if _, present := fact["value"]; !present {
					return nil
				}
			} else if emptyFeedEntity(fact) {
				return nil
			}
			return fact
		}
		if entry == "" {
			return nil
		}
		return entry
	}
	if info, ok := result["info"].(map[string]any); ok {
		facts := Object{}
		for key, entry := range info {
			fact := normalize(entry)
			if fact == nil {
				continue
			}
			if entries, ok := fact.([]any); ok && len(entries) == 0 {
				continue
			}
			facts[key] = fact
		}
		delete(result, "info")
		if len(facts) > 0 {
			result["info"] = facts
		}
	}
	return result
}

func resolveFeedMetadata(ctx context.Context, feed, params Object) (Object, error) {
	definitions := object(feed["params"])
	values := Object{}
	for key, definition := range definitions {
		param := object(definition)
		parsed, err := parseFeedParam(ctx, param, params[key])
		if err != nil {
			var failure *Error
			if !errors.As(err, &failure) || failure.Code != "INVALID_PARAMS" {
				return nil, err
			}
			parsed, err = parseFeedParam(ctx, param, nil)
			if err != nil {
				return nil, err
			}
		}
		values[key] = parsed
	}
	return renderFeedMetadata(ctx, feed, values)
}

// Loader inputs are already normalized. Only unresolved card and catalog
// metadata needs the default fallback in resolveFeedMetadata.
func renderFeedMetadata(ctx context.Context, feed, values Object) (Object, error) {
	definitions := object(feed["params"])
	scope := Object{"feed": feedTemplateParams(definitions, values)}
	rendered, err := renderFeedMetadataValue(ctx, object(feed["metadata"]), scope, definitions, "feed.metadata")
	if err != nil {
		return nil, err
	}
	metadata := normalizeFeedInformation(object(rendered))
	if source, ok := feed["source"].(map[string]any); ok {
		if err := resolveSourceMetadataURLs(metadata, source); err != nil {
			return nil, err
		}
	}
	return metadata, nil
}

func resolveFeedResult(ctx context.Context, feed, normalizedParams Object, result FeedResult) (FeedResult, error) {
	metadata, err := renderFeedMetadata(ctx, feed, normalizedParams)
	if err != nil {
		return FeedResult{}, err
	}
	result.Feed = Object{"id": feed["id"], "metadata": metadata}
	for _, key := range []string{"network", "params", "source", "version"} {
		if value, present := feed[key]; present {
			result.Feed[key] = value
		}
	}
	// The shared result serves multiple cards. Only fields inherited from the
	// Feed can be replaced by card defaults, even if a loader returns the same text.
	for key := range metadata {
		if _, loaded := result.Metadata[key]; !loaded {
			result.DefaultedFields = append(result.DefaultedFields, key)
		}
	}
	sort.Strings(result.DefaultedFields)
	result.Metadata = mergeFeedMetadata(metadata, result.Metadata)
	return result, nil
}
