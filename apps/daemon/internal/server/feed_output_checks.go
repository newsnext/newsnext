package server

import (
	"context"
	"fmt"

	"github.com/MoeForge/moego/json"
)

// Only cached results cross back from storage. Fresh loads already have
// validated definitions, normalized parameters and checked loader output.
func validateCachedFeed(ctx context.Context, result FeedResult) error {
	if err := validate("feed.cached", result.Feed); err != nil {
		return err
	}
	if len(result.Metadata) > 0 {
		if err := validate("feed.metadata", result.Metadata); err != nil {
			return err
		}
	}
	if len(result.DefaultedFields) > 0 {
		if err := validate("feed.defaultedFields", schemaInput(result.DefaultedFields)); err != nil {
			return err
		}
	}
	return validateStoredItems(ctx, result.Items)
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
