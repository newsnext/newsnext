package server

import (
	"github.com/MoeForge/moego/json"
	"github.com/MoeForge/moego/ojson"
)

// Prefixes keep an explicit ID distinct from an equal-looking fallback URL.
// Callers supply the Feed stream scope separately.
func feedItemKey(id, url string) string {
	if id != "" {
		return "id:" + id
	}
	return "url:" + url
}

// Read the identity of an already validated item without decoding the body.
func rawFeedItemKey(item json.RawMessage) string {
	return feedItemKey(ojson.GetBytesNoCopy(item, "id").Str, ojson.GetBytesNoCopy(item, "url").Str)
}

func historyIdentityKey(identity Object) string {
	return canonical([]any{identity["sourceId"], feedItemKey(text(identity["id"]), text(identity["url"]))})
}
