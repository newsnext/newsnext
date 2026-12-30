package server

import (
	"errors"
	"slices"
	"strconv"

	"github.com/santhosh-tekuri/jsonschema/v6"
	"github.com/santhosh-tekuri/jsonschema/v6/kind"
)

// Keep author-facing loader paths and messages independent of the validator's
// schema URLs. Only failed records need a path or union-branch diagnostics.
func feedOutputError(location string, value Object, err error) error {
	var root *jsonschema.ValidationError
	if !errors.As(err, &root) {
		return err
	}
	failure := feedSchemaFailure(root)
	path := failure.InstanceLocation
	switch failure.ErrorKind.(type) {
	case *kind.PropertyNames:
		// The library reuses the parent location slice for propertyNames
		// errors. Only info has this constraint on items and metadata.
		return invalidFeedOutput(location + ".info contains an invalid key")
	case *kind.AdditionalProperties:
		if slices.Equal(path, []string{"info"}) {
			return invalidFeedOutput(location + ".info contains an invalid key")
		}
	}
	var current any = value
	for _, part := range path {
		switch v := current.(type) {
		case []any:
			i, _ := strconv.Atoi(part)
			location += "[" + part + "]"
			current = v[i]
		case Object:
			location += "." + part
			current = v[part]
		}
	}
	switch issue := failure.ErrorKind.(type) {
	case *kind.AdditionalProperties:
		return invalidFeedOutput(location + "." + slices.Min(issue.Properties) + " is not supported")
	case *kind.Required:
		field := issue.Missing[0]
		location += "." + field
		path = append(slices.Clone(path), field)
	case *kind.Minimum:
		return invalidFeedOutput(location + " must not be negative")
	case *kind.Pattern:
		if len(path) == 2 && path[0] == "title" {
			return invalidFeedOutput(location + " must be a non-empty string")
		}
	case *kind.Not:
		return invalidFeedOutput(location + " cannot contain both text and markdown")
	}
	return invalidFeedOutput(location + feedOutputExpectation(path))
}

func feedOutputExpectation(path []string) string {
	if len(path) == 0 {
		return " must be an object"
	}
	switch path[0] {
	case "title":
		if len(path) == 1 {
			return " must be a non-empty title array"
		}
		if len(path) == 2 {
			return " must be an entity"
		}
	case "info":
		if len(path) == 1 {
			return " must be an object"
		}
		if len(path) == 2 || path[2] == "value" {
			return " must be a finite scalar"
		}
		if len(path) == 3 {
			if path[2] == "hidden" {
				return " must be boolean"
			}
			if _, err := strconv.Atoi(path[2]); err == nil {
				return " must be an entity"
			}
		}
	case "type":
		return ` must be "list", "ranking" or "timeline"`
	case "stats", "publishedAt":
		if path[0] == "stats" && len(path) == 1 {
			return " must be an object"
		}
		return " must be a finite number"
	case "mark":
		if len(path) == 1 {
			return " must be a picture object"
		}
	case "content":
		if len(path) == 1 {
			return " must be an object"
		}
		if path[1] == "pictures" {
			if len(path) == 2 {
				return "[0] must be a non-empty string"
			}
			return " must be a non-empty string"
		}
	}
	last := path[len(path)-1]
	if len(path) == 1 || last == "name" || last == "src" {
		return " must be a non-empty string"
	}
	return " must be a string"
}
