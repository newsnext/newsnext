package server

import (
	"slices"

	"newsnext/server/internal/feedvalue"
)

// Recognize already-normalized NewsItems only. Empty optional values need
// cleanup even when the SDK schema permits them. Leave other constraints
// and all diagnostics to Schema.Validate.
type itemCheck func(any) bool

var checkLoaderItem itemCheck

// The SDK definition has already been compiled and its shared references
// expanded. Read this one tree without mirroring the validator's internals.
func buildItemCheck(field string, def Object) itemCheck {
	only := func(keywords ...string) bool {
		for k := range def {
			if !slices.Contains(keywords, k) {
				return false
			}
		}
		return true
	}
	switch {
	case def["anyOf"] != nil && only("anyOf"):
		var checks []itemCheck
		for _, branch := range array(def["anyOf"]) {
			checks = append(checks, buildItemCheck("", object(branch)))
		}
		return func(v any) bool {
			for _, check := range checks {
				if check(v) {
					return true
				}
			}
			return false
		}
	case def["type"] == "string" && only("type", "pattern"):
		switch def["pattern"] {
		case nil:
			// A fact's explicit empty display text is meaningful.
			if field == "text" {
				return func(v any) bool { _, ok := v.(string); return ok }
			}
			fallthrough
		case `^[\s\S]`:
			return func(v any) bool { return text(v) != "" }
		case `\S`:
			return func(v any) bool { return (nonBlankPattern{}).MatchString(text(v)) }
		}
	case def["type"] == "number" && only("type", "minimum") && number(def["minimum"]) == 0:
		if def["minimum"] == nil {
			return feedvalue.IsFiniteNumber
		}
		return func(v any) bool { return feedvalue.IsFiniteNumber(v) && number(v) >= 0 }
	case def["type"] == "boolean" && only("type"):
		return func(v any) bool { _, ok := v.(bool); return ok }
	case def["type"] == "array" && only("type", "items", "minItems") && number(def["minItems"]) <= 1:
		check := buildItemCheck("", object(def["items"]))
		return func(v any) bool {
			values, _ := v.([]any)
			for _, elem := range values {
				if !check(elem) {
					return false
				}
			}
			return len(values) > 0
		}
	case def["type"] == "object" && def["additionalProperties"] == false &&
		only("type", "patternProperties", "propertyNames", "additionalProperties"):
		names, patterns := object(def["propertyNames"]), object(def["patternProperties"])
		not := object(names["not"])
		entry := object(patterns[`^[A-Za-z0-9_-]+$`])
		if len(patterns) != 1 || len(entry) == 0 || len(names) != 1 || len(not) != 1 || not["enum"] == nil {
			break
		}
		excluded := array(not["enum"])
		check := buildItemCheck("", entry)
		return func(v any) bool {
			obj, _ := v.(Object)
			for k, value := range obj {
				if !identifier.MatchString(k) || slices.Contains(excluded, any(k)) || !check(value) {
					return false
				}
			}
			return len(obj) > 0
		}
	case def["type"] == "object" && def["additionalProperties"] == false && number(def["minProperties"]) <= 1 &&
		only("type", "properties", "required", "additionalProperties", "minProperties", "not"):
		not := object(def["not"])
		disallowed := stringArray(not["required"])
		if def["not"] != nil && (len(not) != 1 || len(disallowed) == 0) {
			break
		}
		required := stringArray(def["required"])
		fields := make(map[string]itemCheck)
		for name, sub := range object(def["properties"]) {
			fields[name] = buildItemCheck(name, object(sub))
		}
		return func(v any) bool {
			obj, _ := v.(Object)
			if len(obj) == 0 || !hasFields(obj, required) || len(disallowed) > 0 && hasFields(obj, disallowed) {
				return false
			}
			for k, value := range obj {
				if check := fields[k]; check == nil || !check(value) {
					return false
				}
			}
			return true
		}
	}
	return func(any) bool { return false }
}

func hasFields(obj Object, keys []string) bool {
	for _, key := range keys {
		if _, ok := obj[key]; !ok {
			return false
		}
	}
	return true
}
