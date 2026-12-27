package protocol

import "strings"

// DisplayTitle joins normalized title segments and entity names just as the
// Web client does when it needs a plain text label.
func DisplayTitle(value any) string {
	if title, ok := value.(string); ok {
		return strings.TrimSpace(title)
	}
	var parts []string
	segments, _ := value.([]any)
	for _, part := range segments {
		name, ok := part.(string)
		if !ok {
			entity, _ := part.(map[string]any)
			name, _ = entity["name"].(string)
		}
		if name = strings.TrimSpace(name); name != "" {
			parts = append(parts, name)
		}
	}
	return strings.Join(parts, " · ")
}
