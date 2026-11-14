package server

// Prefixes keep an explicit ID distinct from an equal-looking fallback URL.
// Callers supply the Feed stream scope separately.
func feedItemKey(item Object) string {
	if id := text(item["id"]); id != "" {
		return "id:" + id
	}
	return "url:" + text(item["url"])
}

func historyIdentityKey(identity Object) string {
	return canonical([]any{identity["sourceId"], feedItemKey(identity)})
}
