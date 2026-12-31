package server

import (
	"github.com/santhosh-tekuri/jsonschema/v6"
	"github.com/santhosh-tekuri/jsonschema/v6/kind"
	"golang.org/x/text/language"
	"golang.org/x/text/message"
)

// Report the failing input field without exposing the internal schema or
// the errors for unrelated method variants.
func invalidInput(err error, action *methodDescriptor) error {
	root, ok := err.(*jsonschema.ValidationError)
	if !ok {
		return invalid(err.Error())
	}
	failure := schemaFailure(root)
	// An alternative like board.delete must present both choices. A single
	// missing property from one branch can suggest an unintended deletion.
	if action != nil && len(failure.InstanceLocation) == 0 {
		_, tooFew := failure.ErrorKind.(*kind.MinProperties)
		if action.Input["anyOf"] != nil || tooFew {
			return invalid(action.Description)
		}
	}
	printer := message.NewPrinter(language.English)
	detail := failure.ErrorKind.LocalizedString(printer)
	switch failure.ErrorKind.(type) {
	case *kind.Const:
		detail = "unsupported value"
	case *kind.AdditionalProperties:
		for _, other := range root.Causes {
			if _, missing := other.ErrorKind.(*kind.Required); missing && len(failure.InstanceLocation) == 0 {
				detail += ", " + other.ErrorKind.LocalizedString(printer)
			}
		}
	}
	if len(failure.InstanceLocation) > 0 {
		detail = failure.BasicOutput().InstanceLocation + ": " + detail
	}
	return invalid(detail)
}

// Select the matching union branch (e.g. a history query or a Feed loader)
// and prefer unexpected keys over the missing fields caused by typos.
func schemaFailure(e *jsonschema.ValidationError) *jsonschema.ValidationError {
	switch e.ErrorKind.(type) {
	case *kind.OneOf, *kind.PropertyNames:
		return e
	}
	_, union := e.ErrorKind.(*kind.AnyOf)
	var best, mismatch *jsonschema.ValidationError
	for _, child := range e.Causes {
		if union {
			if discriminator := discriminatorFailure(child, len(e.InstanceLocation)); discriminator != nil {
				mismatch = discriminator
				continue
			}
		}
		current := schemaFailure(child)
		if best == nil || preferIssue(current, best) {
			best = current
		}
	}
	if mismatch != nil && (best == nil || issuePriority(best) == 0 && len(best.InstanceLocation) < len(mismatch.InstanceLocation)) {
		return mismatch
	}
	if best != nil {
		return best
	}
	return e
}

func preferIssue(current, best *jsonschema.ValidationError) bool {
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
	return issuePriority(current) > issuePriority(best)
}

func discriminatorFailure(e *jsonschema.ValidationError, depth int) *jsonschema.ValidationError {
	path := e.InstanceLocation
	if _, literal := e.ErrorKind.(*kind.Const); literal && len(path) == depth+1 && (path[depth] == "type" || path[depth] == "op") {
		return e
	}
	if _, nestedUnion := e.ErrorKind.(*kind.AnyOf); !nestedUnion && len(path) == depth {
		for _, child := range e.Causes {
			if mismatch := discriminatorFailure(child, depth); mismatch != nil {
				return mismatch
			}
		}
	}
	return nil
}

func issuePriority(e *jsonschema.ValidationError) int {
	switch e.ErrorKind.(type) {
	case *kind.AdditionalProperties:
		return 2
	case *kind.Type, *kind.Const:
		return 0
	}
	return 1
}
