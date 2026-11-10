package server

import "strings"

type requestFields struct{ required, optional string }

var rpcInputs = map[string]requestFields{
	"app.markItemRead": {"url", ""},
	"app.readItems":    {"urls", ""},
	"status":           {}, "stop": {}, "catalog.reload": {}, "app.state": {}, "app.feedCatalog": {}, "app.exportData": {"slices", ""}, "app.importData": {"slices file", ""}, "app.resetData": {"boardName", ""}, "app.connection": {}, "app.webAccess": {}, "app.invalidateFeedRequests": {}, "insights.list": {}, "plugins.list": {}, "plugins.actions": {}, "localActions.list": {},
	"actions.list": {"", "name prefix"}, "actions.execute": {"name input", ""}, "app.action": {"name input", ""}, "app.patchSettings": {"patch", ""}, "app.selectBrowser": {"browserId", ""}, "app.identifyBrowser": {"origin challenge", ""}, "app.checkWebPort": {"port", ""}, "app.updateWebAccess": {"lanAccess requirePassword", "enabled password port"}, "app.ranking": {"cardId url feedVersion params", ""},
	"javascript.eval": {"script", "timeoutMs pretty"}, "plugins.execute": {"name input", "timeoutMs"}, "localActions.execute": {"name input", "timeoutMs"}, "actions.runDirectory": {"directory input", "timeoutMs"}, "insights.data": {"insightId", "cardIds params"}, "insights.readSnapshot": {"insightId", "cardIds params"}, "insights.validate": {"", "insightId"}, "insights.create": {"insightId", "preset force"}, "history.search": {"", "boardIds cardIds keyword searchIn direction deduplicateBy limit cursor"}, "cache.getMany": {"namespace keys", ""}, "cache.putMany": {"namespace entries", "ttlMs"}, "collection.status": {},
}

func checkFields(input Object, fields requestFields) error {
	allowed := map[string]bool{}
	for _, key := range strings.Fields(fields.required) {
		allowed[key] = true
		if _, ok := input[key]; !ok {
			return invalid("Missing request field: " + key)
		}
	}
	for _, key := range strings.Fields(fields.optional) {
		allowed[key] = true
	}
	for key := range input {
		if !allowed[key] {
			return invalid("Unknown request field: " + key)
		}
	}
	return nil
}
func validateRequest(method string, input Object) error {
	fields, known := rpcInputs[method]
	if !known {
		return nil
	}
	if err := checkFields(input, fields); err != nil {
		return err
	}
	for key, value := range input {
		switch key {
		case "input", "patch", "params":
			if _, ok := value.(map[string]any); !ok {
				return invalid(key + " must be an object")
			}
		case "boardIds", "cardIds", "keys", "urls":
			if _, ok := value.([]string); !ok {
				values, ok := value.([]any)
				if !ok {
					return invalid(key + " must be an array")
				}
				for _, value := range values {
					if _, ok := value.(string); !ok {
						return invalid(key + " must contain strings")
					}
				}
			}
		case "timeoutMs":
			if err := checkInteger(value, 1, 600000); err != nil {
				return err
			}
		case "ttlMs":
			if err := checkInteger(value, 0, 315360000000); err != nil {
				return err
			}
		case "port":
			if err := checkInteger(value, 1, 65535); err != nil {
				return err
			}
		case "feedVersion":
			if err := checkInteger(value, 1, 9007199254740991); err != nil {
				return err
			}
		case "limit":
			if err := checkInteger(value, 1, 250); err != nil {
				return err
			}
		case "pretty", "force", "enabled", "lanAccess", "requirePassword":
			if _, ok := value.(bool); !ok {
				return invalid(key + " must be a boolean")
			}
		case "direction":
			if value != "asc" && value != "desc" {
				return invalid("Invalid search direction")
			}
		case "searchIn":
			if value != "title" && value != "fullText" {
				return invalid("Invalid search target")
			}
		case "entries":
			values, ok := value.([]any)
			if !ok || len(values) > 100 {
				return invalid("entries must be an array with at most 100 entries")
			}
			for _, value := range values {
				entry, ok := value.(map[string]any)
				if !ok {
					return invalid("Cache entries must be objects")
				}
				if err := checkFields(entry, requestFields{"key value", ""}); err != nil {
					return err
				}
				if _, ok := entry["key"].(string); !ok {
					return invalid("Cache keys must be strings")
				}
			}
		default:
			if _, ok := value.(string); !ok {
				return invalid(key + " must be a string")
			}
		}
	}
	return nil
}
func validateHistory(input Object) error {
	fields := map[string]requestFields{"datasets": {"type", "limit cursor historyScopeId sourceId feedId feedVersion"}, "observations": {"type datasetId", "from to cursor limit"}, "get": {"type datasetId observedAt", ""}, "compare": {"type datasetId before after", ""}}
	definition, ok := fields[text(input["type"])]
	if !ok {
		return invalid("Unknown history query type")
	}
	if err := checkFields(input, definition); err != nil {
		return err
	}
	for key, value := range input {
		switch key {
		case "type", "datasetId", "historyScopeId", "sourceId", "feedId":
			if value, ok := value.(string); !ok || value == "" {
				return invalid("Invalid history identifier")
			}
		case "cursor":
			if input["type"] == "datasets" {
				if _, ok := value.(string); !ok {
					return invalid("Invalid dataset cursor")
				}
			} else if err := checkInteger(value, 0, 9007199254740991); err != nil {
				return err
			}
		case "limit":
			if err := checkInteger(value, 1, 250); err != nil {
				return err
			}
		case "feedVersion":
			if err := checkInteger(value, 1, 9007199254740991); err != nil {
				return err
			}
		default:
			if err := checkInteger(value, 0, 9007199254740991); err != nil {
				return err
			}
		}
	}
	if input["from"] != nil && input["to"] != nil && number(input["from"]) > number(input["to"]) {
		return invalid("from must not exceed to")
	}
	if input["type"] == "compare" && number(input["before"]) > number(input["after"]) {
		return invalid("before must not exceed after")
	}
	return nil
}
