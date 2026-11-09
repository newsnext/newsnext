package server

import "strings"

// Feed failures are persisted by collection policies and logs. Remove execution
// credentials before those errors leave the execution boundary.
func redactCredentialError(err error, secrets []string) error {
	if err == nil || len(secrets) == 0 {
		return err
	}
	pairs := []string{}
	for _, value := range secrets {
		if value != "" {
			pairs = append(pairs, value, "[redacted]")
		}
	}
	if len(pairs) == 0 {
		return err
	}
	replacer := strings.NewReplacer(pairs...)
	failure := *errorValue(err)
	failure.Message = replacer.Replace(failure.Message)
	failure.LoginURL = replacer.Replace(failure.LoginURL)
	failure.Diagnostics = clone(failure.Diagnostics)
	var redact func(any) any
	redact = func(value any) any {
		switch value := value.(type) {
		case string:
			return replacer.Replace(value)
		case Object:
			for key, item := range value {
				value[key] = redact(item)
			}
			return value
		case []any:
			for index, item := range value {
				value[index] = redact(item)
			}
			return value
		default:
			return value
		}
	}
	for _, diagnostic := range failure.Diagnostics {
		redact(diagnostic)
	}
	return &failure
}
