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
	failure := schemaFailure(root)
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
