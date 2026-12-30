package server

import (
	"context"
	"fmt"
	"slices"
)

func invalidFeedOutput(message string) error {
	return fmt.Errorf("Invalid Feed loader result: %s", message)
}

func feedOutputKeys(value Object, allowed []string, location string) error {
	for key := range value {
		if !slices.Contains(allowed, key) {
			return invalidFeedOutput(location + "." + key + " is not supported")
		}
	}
	return nil
}

func prepareNewsItem(item Object) (Object, error) {
	if _, ok := item["title"].([]any); ok && checkLoaderItem(item) {
		return item, nil
	}
	item = normalizeNewsItem(item)
	return item, validateNormalizedItem(item)
}

func normalizeNewsItem(item Object) Object {
	item = normalizeFeedInformation(item)
	for _, key := range []string{"stats", "content", "mark"} {
		if nested, ok := item[key].(map[string]any); ok {
			normalized := withoutEmptyFeedValues(nested)
			if key == "content" {
				if pictures, list := normalized["pictures"].([]any); list && len(pictures) == 0 {
					delete(normalized, "pictures")
				}
			}
			if len(normalized) == 0 || (key == "mark" && normalized["src"] == nil) {
				delete(item, key)
			} else {
				item[key] = normalized
			}
		}
	}
	return item
}

// Loader options end at normalization. Keep the values unencoded until the
// collection chooses its entries, preserving absent and explicitly empty metadata.
type normalizedFeedOutput struct {
	Items    []Object `json:"items"`
	Metadata Object   `json:"metadata,omitzero"`
}

func validateNormalizedItem(item Object) error {
	if checkLoaderItem(item) {
		return nil
	}
	return schemas["feed.loaderItem"].Validate(item)
}

func normalizeFeedOutput(ctx context.Context, value any) (*normalizedFeedOutput, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	output, ok := value.(map[string]any)
	items, list := output["items"].([]any)
	if !ok || !list {
		return nil, invalidFeedOutput("expected an object containing an items array")
	}
	allowEmpty, valid := output["allowEmpty"].(bool)
	if _, present := output["allowEmpty"]; present && !valid {
		return nil, invalidFeedOutput("allowEmpty must be a boolean")
	}
	if len(items) == 0 && !allowEmpty {
		return nil, invalidFeedOutput("No Feed items. Refresh to try again.")
	}
	if err := feedOutputKeys(output, []string{"items", "metadata", "allowEmpty"}, "Feed loader output"); err != nil {
		return nil, err
	}
	if err := initializeContracts(); err != nil {
		return nil, err
	}
	result := &normalizedFeedOutput{Items: make([]Object, len(items))}
	for index, value := range items {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		item, ok := value.(Object)
		if !ok {
			return nil, invalidFeedOutput(fmt.Sprintf("items[%d] must be an object", index))
		}
		item, err := prepareNewsItem(item)
		if err != nil {
			return nil, feedOutputError(fmt.Sprintf("items[%d]", index), item, err)
		}
		result.Items[index] = item
	}
	if value, present := output["metadata"]; present {
		metadata, ok := value.(map[string]any)
		if !ok {
			return nil, invalidFeedOutput("metadata must be an object")
		}
		metadata = normalizeFeedInformation(metadata)
		if err := schemas["feed.loaderMetadata"].Validate(metadata); err != nil {
			return nil, feedOutputError("metadata", metadata, err)
		}
		result.Metadata = metadata
	}
	return result, ctx.Err()
}
