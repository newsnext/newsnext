package server

import (
	"fmt"
	"slices"
	"strconv"
	"strings"

	"github.com/MoeForge/moego/regexp"
	"github.com/santhosh-tekuri/jsonschema/v6"
	"github.com/santhosh-tekuri/jsonschema/v6/kind"
	"golang.org/x/text/language"
	"golang.org/x/text/message"
)

// Expansion traces are only needed when an authored Feed fails validation.
func validateExpandedFeed(id string, index int, feed, snippets, config Object) error {
	if err := initializeContracts(); err != nil {
		return err
	}
	err := schemas["feed"].Validate(config)
	root, ok := err.(*jsonschema.ValidationError)
	if !ok {
		return err
	}
	failure := feedSchemaFailure(root)
	path := slices.Clone(failure.InstanceLocation)
	var detail string
	switch issue := failure.ErrorKind.(type) {
	case *kind.AdditionalProperties:
		key := slices.Min(issue.Properties)
		path = append(path, key)
		quoted := strconv.Quote(key)
		detail = fmt.Sprintf("unknown property '%s'", quoted[1:len(quoted)-1])
	case *kind.Required:
		if len(issue.Missing) == 1 {
			path = append(path, issue.Missing[0])
		}
		detail = "must have required properties " + strings.Join(issue.Missing, ", ")
	case *kind.Const:
		detail = "unsupported value"
	case *kind.Pattern:
		detail = "invalid format"
	case *kind.OneOf:
		if slices.Equal(path, []string{"loader"}) {
			detail = "must have exactly one of url, exec or request"
		}
	case *kind.Not:
		if slices.Equal(path, []string{"loader"}) {
			detail = "query and fetchOptions require a url input"
		} else if slices.Equal(path, []string{"loader", "fetchOptions"}) {
			detail = "cannot combine body and json"
		}
	}
	if detail == "" {
		detail = failure.ErrorKind.LocalizedString(message.NewPrinter(language.English))
	}
	trace := &feedTrace{origins: Object{}}
	expandFeedConfig(feed, snippets, trace)
	return invalid(fmt.Sprintf("Invalid Feed '%s' at %s: %s", id, trace.authoredPath(index, path), detail))
}

// JSON Schema reports every failing union branch. Prefer the declared loader,
// parameter or transform and surface typos ahead of the resulting missing keys.
func feedSchemaFailure(e *jsonschema.ValidationError) *jsonschema.ValidationError {
	switch e.ErrorKind.(type) {
	case *kind.OneOf, *kind.PropertyNames:
		return e
	}
	_, union := e.ErrorKind.(*kind.AnyOf)
	var best, mismatch *jsonschema.ValidationError
	for _, child := range e.Causes {
		if union {
			if discriminator := feedDiscriminatorFailure(child, len(e.InstanceLocation)); discriminator != nil {
				mismatch = discriminator
				continue
			}
		}
		current := feedSchemaFailure(child)
		if best == nil || preferFeedIssue(current, best) {
			best = current
		}
	}
	if mismatch != nil && (best == nil || feedIssuePriority(best) == 0 && len(best.InstanceLocation) < len(mismatch.InstanceLocation)) {
		return mismatch
	}
	if best != nil {
		return best
	}
	return e
}

func preferFeedIssue(current, best *jsonschema.ValidationError) bool {
	if len(current.InstanceLocation) != len(best.InstanceLocation) {
		return len(current.InstanceLocation) > len(best.InstanceLocation)
	}
	// Multiple object alternatives can reject the same value. Prefer the
	// branch recognizing more of its fields, e.g. a formatted value vs an entity.
	a, left := current.ErrorKind.(*kind.AdditionalProperties)
	b, right := best.ErrorKind.(*kind.AdditionalProperties)
	if left && right {
		return len(a.Properties) < len(b.Properties)
	}
	return feedIssuePriority(current) > feedIssuePriority(best)
}

func feedDiscriminatorFailure(e *jsonschema.ValidationError, depth int) *jsonschema.ValidationError {
	path := e.InstanceLocation
	if _, literal := e.ErrorKind.(*kind.Const); literal && len(path) == depth+1 && (path[depth] == "type" || path[depth] == "op") {
		return e
	}
	if _, nestedUnion := e.ErrorKind.(*kind.AnyOf); !nestedUnion && len(path) == depth {
		for _, child := range e.Causes {
			if mismatch := feedDiscriminatorFailure(child, depth); mismatch != nil {
				return mismatch
			}
		}
	}
	return nil
}

func feedIssuePriority(e *jsonschema.ValidationError) int {
	switch e.ErrorKind.(type) {
	case *kind.AdditionalProperties:
		return 2
	case *kind.Type, *kind.Const:
		return 0
	}
	return 1
}

var feedPathKey = regexp.MustCompile(`^[\w-]+$`)

func (trace *feedTrace) authoredPath(index int, keys []string) string {
	var pointer, path strings.Builder
	for _, key := range keys {
		pointer.WriteString("/" + pointerKey(key))
		if feedPathKey.MatchString(key) {
			path.WriteString("." + key)
		} else {
			path.WriteString("[" + strconv.Quote(key) + "]")
		}
	}
	location := fmt.Sprintf("feeds[%d]", index)
	target := pointer.String()
	for _, omitted := range trace.omitted {
		if target == omitted || strings.HasPrefix(target, omitted+"/") {
			return location + ".omit"
		}
	}
	origin := ""
	for key, value := range trace.origins {
		if key == target || strings.HasPrefix(target, key+"/") || strings.HasPrefix(key, target+"/") {
			if origin != "" && origin != value {
				return location + path.String()
			}
			origin = text(value)
		}
	}
	if origin != "" && origin != "feed" {
		location = origin
	}
	return location + path.String()
}
