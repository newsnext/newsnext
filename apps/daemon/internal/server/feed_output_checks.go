package server

import (
	"context"
	"fmt"

	"github.com/MoeForge/moego/json"
)

// These parts of a Feed result still contain runtime-defined values. Check
// them against their original SDK subschemas without decoding the item array.
func validateFeedFields(load Load) error {
	if err := initializeContracts(); err != nil {
		return err
	}
	if !plainJSON(load.Params, 0) {
		return invalid("Invalid Feed parameters")
	}
	fields := schemas["feed.load.output"].Properties["result"].Properties
	check := func(key string, value any) error {
		if err := fields[key].Validate(schemaInput(value)); err != nil {
			return invalid("Invalid Feed " + key + ": " + err.Error())
		}
		return nil
	}
	if err := check("feed", load.Result.Feed); err != nil {
		return err
	}
	if len(load.Result.Metadata) > 0 {
		if err := check("metadata", load.Result.Metadata); err != nil {
			return err
		}
	}
	if len(load.Result.DefaultedFields) > 0 {
		values := make([]any, len(load.Result.DefaultedFields))
		for i, key := range load.Result.DefaultedFields {
			values[i] = key
		}
		return check("defaultedFields", values)
	}
	return nil
}

// Stored items must already be normalized. Do not repair damaged records.
func validateStoredItem(data json.RawMessage) error {
	var item Object
	if err := json.UnmarshalNoCopy(data, &item); err != nil || item == nil {
		return invalid("Expected a stored NewsItem object")
	}
	return validateNormalizedItem(item)
}

func validateStoredItems(ctx context.Context, items []json.RawMessage) error {
	if items == nil {
		return invalid("Cached Feed is missing its items array")
	}
	if len(items) == 0 {
		return ctx.Err()
	}
	if err := initializeContracts(); err != nil {
		return err
	}
	for i, data := range items {
		if err := ctx.Err(); err != nil {
			return err
		}
		if err := validateStoredItem(data); err != nil {
			return invalid(fmt.Sprintf("Invalid cached Feed item at items[%d]: %v", i, err))
		}
	}
	return nil
}
