package server

import (
	"context"
	"fmt"
	"math"
	"slices"
	"strings"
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

func feedOutputString(value any, location string, required bool) error {
	text, ok := value.(string)
	if required {
		if !ok || strings.TrimFunc(text, feedWhitespace) == "" {
			return invalidFeedOutput(location + " must be a non-empty string")
		}
	} else if !ok {
		return invalidFeedOutput(location + " must be a string")
	}
	return nil
}

func finiteFeedNumber(value any) bool {
	switch value.(type) {
	case float64, int, int64:
		return !math.IsNaN(number(value)) && !math.IsInf(number(value), 0)
	}
	return false
}

func validateFeedEntity(value any, location string) error {
	entity, ok := value.(map[string]any)
	if !ok {
		return invalidFeedOutput(location + " must be an entity")
	}
	if err := feedOutputKeys(entity, []string{"id", "name", "icon", "url"}, location); err != nil {
		return err
	}
	if err := feedOutputString(entity["name"], location+".name", true); err != nil {
		return err
	}
	for _, key := range []string{"id", "icon", "url"} {
		if value, present := entity[key]; present {
			if err := feedOutputString(value, location+"."+key, false); err != nil {
				return err
			}
		}
	}
	return nil
}

func validateFeedTitle(value any, location string) error {
	parts, ok := value.([]any)
	if !ok || len(parts) == 0 {
		return invalidFeedOutput(location + " must be a non-empty title array")
	}
	for index, part := range parts {
		path := fmt.Sprintf("%s[%d]", location, index)
		if _, text := part.(string); text {
			if err := feedOutputString(part, path, true); err != nil {
				return err
			}
		} else if err := validateFeedEntity(part, path); err != nil {
			return err
		}
	}
	return nil
}

func validateFeedScalar(value any, location string) error {
	switch value.(type) {
	case string, bool:
		return nil
	}
	if !finiteFeedNumber(value) {
		return invalidFeedOutput(location + " must be a finite scalar")
	}
	return nil
}

func validateFeedInfo(value any, location string) error {
	info, ok := value.(map[string]any)
	if !ok {
		return invalidFeedOutput(location + " must be an object")
	}
	for key, value := range info {
		path := location + "." + key
		if !identifier.MatchString(key) || forbiddenFeedKey(key) {
			return invalidFeedOutput(location + " contains an invalid key")
		}
		if entities, ok := value.([]any); ok {
			for index, entity := range entities {
				if err := validateFeedEntity(entity, fmt.Sprintf("%s[%d]", path, index)); err != nil {
					return err
				}
			}
		} else if fact, ok := value.(map[string]any); ok {
			if _, named := fact["name"]; named {
				if err := validateFeedEntity(fact, path); err != nil {
					return err
				}
				continue
			}
			if err := feedOutputKeys(fact, []string{"value", "text", "hidden"}, path); err != nil {
				return err
			}
			if err := validateFeedScalar(fact["value"], path+".value"); err != nil {
				return err
			}
			if text, present := fact["text"]; present {
				if err := feedOutputString(text, path+".text", false); err != nil {
					return err
				}
			}
			if hidden, present := fact["hidden"]; present {
				if _, ok := hidden.(bool); !ok {
					return invalidFeedOutput(path + ".hidden must be boolean")
				}
			}
		} else if err := validateFeedScalar(value, path); err != nil {
			return err
		}
	}
	return nil
}

func validateFeedContent(value any, location string) error {
	content, ok := value.(map[string]any)
	if !ok {
		return invalidFeedOutput(location + " must be an object")
	}
	if err := feedOutputKeys(content, []string{"text", "markdown", "pictures", "thumbnail"}, location); err != nil {
		return err
	}
	for _, key := range []string{"thumbnail", "text"} {
		if value, present := content[key]; present {
			if err := feedOutputString(value, location+"."+key, false); err != nil {
				return err
			}
		}
	}
	if content["text"] != nil && content["text"] != "" && content["markdown"] != nil && content["markdown"] != "" {
		return invalidFeedOutput(location + " cannot contain both text and markdown")
	}
	if value, present := content["markdown"]; present {
		if err := feedOutputString(value, location+".markdown", false); err != nil {
			return err
		}
	}
	if value, present := content["pictures"]; present {
		pictures, list := value.([]any)
		if !list {
			pictures = []any{value}
		}
		if len(pictures) == 0 {
			return invalidFeedOutput(location + ".pictures must not be empty")
		}
		for index, picture := range pictures {
			if err := feedOutputString(picture, fmt.Sprintf("%s.pictures[%d]", location, index), true); err != nil {
				return err
			}
		}
	}
	for _, key := range []string{"text", "markdown", "pictures", "thumbnail"} {
		if value := content[key]; value != nil && value != "" {
			return nil
		}
	}
	return invalidFeedOutput(location + " must contain text, markdown, or pictures")
}

func validateFeedItem(value any, index int) error {
	location := fmt.Sprintf("items[%d]", index)
	item, ok := value.(map[string]any)
	if !ok {
		return invalidFeedOutput(location + " must be an object")
	}
	if err := feedOutputKeys(item, []string{"id", "title", "url", "publishedAt", "info", "stats", "mark", "content"}, location); err != nil {
		return err
	}
	if id, present := item["id"]; present {
		if err := feedOutputString(id, location+".id", true); err != nil {
			return err
		}
	}
	if err := validateFeedTitle(item["title"], location+".title"); err != nil {
		return err
	}
	if err := feedOutputString(item["url"], location+".url", true); err != nil {
		return err
	}
	if value, present := item["publishedAt"]; present && !finiteFeedNumber(value) {
		return invalidFeedOutput(location + ".publishedAt must be a finite number")
	}
	if value, present := item["stats"]; present {
		stats, ok := value.(map[string]any)
		if !ok {
			return invalidFeedOutput(location + ".stats must be an object")
		}
		if err := feedOutputKeys(stats, []string{"likes", "comments", "reposts", "views", "stars", "score"}, location+".stats"); err != nil {
			return err
		}
		if len(stats) == 0 {
			return invalidFeedOutput(location + ".stats must not be empty")
		}
		for key, value := range stats {
			if !finiteFeedNumber(value) {
				return invalidFeedOutput(location + ".stats." + key + " must be a finite number")
			}
			if key != "score" && number(value) < 0 {
				return invalidFeedOutput(location + ".stats." + key + " must not be negative")
			}
		}
	}
	if value, present := item["info"]; present {
		if err := validateFeedInfo(value, location+".info"); err != nil {
			return err
		}
	}
	if value, present := item["mark"]; present {
		picture, ok := value.(map[string]any)
		if !ok {
			return invalidFeedOutput(location + ".mark must be a picture object")
		}
		if err := feedOutputKeys(picture, []string{"src", "label"}, location+".mark"); err != nil {
			return err
		}
		if err := feedOutputString(picture["src"], location+".mark.src", true); err != nil {
			return err
		}
		if value, present := picture["label"]; present {
			if err := feedOutputString(value, location+".mark.label", false); err != nil {
				return err
			}
		}
	}
	if value, present := item["content"]; present {
		return validateFeedContent(value, location+".content")
	}
	return nil
}

func normalizeFeedItem(value any) any {
	item, ok := value.(map[string]any)
	if !ok {
		return value
	}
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

func normalizeFeedOutput(ctx context.Context, value any) (Object, error) {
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
	normalized := make([]any, 0, min(50, len(items)))
	for index, item := range items {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		value := normalizeFeedItem(item)
		if err := validateFeedItem(value, index); err != nil {
			return nil, err
		}
		if index < 50 {
			normalized = append(normalized, value)
		}
	}
	result := Object{"items": normalized}
	if value, present := output["metadata"]; present {
		metadata, ok := value.(map[string]any)
		if !ok {
			return nil, invalidFeedOutput("metadata must be an object")
		}
		metadata = normalizeFeedInformation(metadata)
		for key, value := range metadata {
			var err error
			switch key {
			case "title":
				err = validateFeedTitle(value, "metadata.title")
			case "info":
				err = validateFeedInfo(value, "metadata.info")
			case "type":
				if value != "list" && value != "ranking" {
					err = invalidFeedOutput(`metadata.type must be "list" or "ranking"`)
				}
			case "id", "icon", "url", "description":
				err = feedOutputString(value, "metadata."+key, true)
			default:
				err = invalidFeedOutput("metadata." + key + " is not supported")
			}
			if err != nil {
				return nil, err
			}
		}
		result["metadata"] = metadata
	}
	return result, ctx.Err()
}
