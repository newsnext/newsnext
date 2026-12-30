package server

import (
	"context"
	"fmt"

	"newsnext/server/internal/feedvalue"
)

func validateFeedConfig(ctx context.Context, config Object) error {
	if number(config["version"]) > 1<<53-1 {
		return invalid("version must be a positive safe integer")
	}
	params := object(config["params"])
	for key, value := range params {
		if _, err := validateParamDefinition(ctx, key, object(value)); err != nil {
			return err
		}
	}
	return validateMetadataTemplates(config["metadata"], params, "metadata")
}

// Return the same normalized default that an omitted input would resolve to.
func validateParamDefinition(ctx context.Context, key string, param Object) (any, error) {
	if param["min"] != nil && param["max"] != nil && number(param["min"]) > number(param["max"]) {
		return nil, invalid("params." + key + ".min must not exceed max")
	}
	seen := map[string]bool{}
	for _, item := range array(param["values"]) {
		option := text(object(item)["value"])
		if seen[option] {
			return nil, invalid("params." + key + ".values must contain unique values")
		}
		seen[option] = true
	}
	value, err := parseFeedParam(ctx, param, feedUndefined)
	if err != nil {
		if pattern, ok := object(param["validate"])["regex"].(string); ok {
			if _, err := feedvalue.CompileRegex(pattern); err != nil {
				return nil, fmt.Errorf("params.%s.validate.regex is invalid: %w", key, err)
			}
		}
		return nil, fmt.Errorf("params.%s.default is invalid: %w", key, err)
	}
	return value, nil
}

func validateMetadataTemplates(value any, params Object, location string) error {
	switch v := value.(type) {
	case string:
		if isInputTemplate(v) {
			_, err := bindFeedTemplate(v, params, location, "metadata")
			return err
		}
	case []any:
		for index, child := range v {
			if err := validateMetadataTemplates(child, params, fmt.Sprintf("%s.%d", location, index)); err != nil {
				return err
			}
		}
	case Object:
		for key, child := range v {
			if err := validateMetadataTemplates(child, params, location+"."+key); err != nil {
				return err
			}
		}
	}
	return nil
}

// Validation of a literal route never sends a request. Templated routes and
// callback requests always go through the same checks at dispatch time.
func (plan *sourceLoader) validateStaticRoute(id string, loader Object) error {
	address, method, err := staticLoaderRequest(loader, plan.baseURL)
	if err != nil || address == "" {
		return err
	}
	target, err := parseNetworkURL(address)
	if err != nil {
		return err
	}
	rule, err := matchFeedNetwork(plan.network, method, target)
	if err != nil {
		return err
	}
	return validateNetworkAccess(id, method, target, rule, len(array(plan.descriptor["secrets"])) > 0)
}
