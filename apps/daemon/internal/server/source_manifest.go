package server

import (
	"bytes"
	"cmp"
	"context"
	"fmt"
	"maps"
	"slices"
	"strconv"
	"strings"

	"github.com/MoeForge/moego/json"
	whatwg "github.com/nationallibraryofnorway/whatwg-url/url"

	"newsnext/server/internal/feedvalue"
)

func validateSourceTree(value any, depth int) error {
	if depth > 32 {
		return invalid("Source nesting exceeds 32 levels")
	}
	switch v := value.(type) {
	case Object:
		for key, child := range v {
			if forbiddenFeedKey(key) {
				return invalid("Reserved Feed key: " + key)
			}
			if err := validateSourceTree(child, depth+1); err != nil {
				return err
			}
		}
	case []any:
		for _, child := range v {
			if err := validateSourceTree(child, depth+1); err != nil {
				return err
			}
		}
	}
	return nil
}

func sourceBaseURL(manifest Object) (string, error) {
	if manifest["baseUrl"] == nil {
		return "", nil
	}
	u, err := whatwg.Parse(text(manifest["baseUrl"]))
	if err != nil || u.Scheme() != "https" && u.Scheme() != "http" || u.Hostname() == "" || u.Username() != "" || u.Password() != "" {
		return "", invalid("baseUrl must be an absolute HTTP(S) URL without credentials")
	}
	return u.Href(false), nil
}

func parseSourceManifest(id string, definition []byte) (Object, error) {
	if id == "" || forbiddenFeedKey(id) || strings.Contains(id, ":") || strings.IndexFunc(id, feedvalue.Whitespace) >= 0 {
		return nil, invalid("Invalid Source ID")
	}
	var manifest Object
	if err := json.Unmarshal(definition, &manifest); err != nil {
		return nil, err
	}
	if err := validateSourceTree(manifest, 0); err != nil {
		return nil, err
	}
	if len(definition) > 2<<20 && len(raw(manifest)) > 2<<20 {
		return nil, invalid("Source exceeds 2 MiB")
	}
	if err := validate("source", manifest); err != nil {
		return nil, err
	}
	if base, err := sourceBaseURL(manifest); err != nil {
		return nil, err
	} else if base != "" {
		manifest["baseUrl"] = base
	}
	feeds := array(manifest["feeds"])
	if len(feeds) > 1000 {
		return nil, invalid("Invalid Source feed count")
	}
	snippets := object(manifest["snippets"])
	seen := map[string]bool{}
	for _, entry := range feeds {
		feed := object(entry)
		key := text(feed["id"])
		if feedvalue.TextLength(id+":"+key) > 200 {
			return nil, invalid("Invalid Feed ID " + key)
		}
		if seen[key] {
			return nil, invalid("Duplicate Feed ID '" + id + ":" + key + "'")
		}
		seen[key] = true
		for _, name := range stringArray(feed["use"]) {
			if _, ok := snippets[name]; !ok {
				return nil, invalid(fmt.Sprintf("Invalid Feed '%s:%s'.use: unknown snippet '%s'", id, key, name))
			}
		}
	}
	return manifest, nil
}

// Only query strings need object insertion order. Keep it out of the public
// manifest, including during schema validation and developer inspection.
type queryFragment struct {
	Loader struct{ Query json.RawMessage }
}
type queryOrder struct {
	Snippets map[string]queryFragment
	Feeds    []queryFragment
}

func (order *queryOrder) keys(index int, feed, query Object) []string {
	if len(query) < 2 || index >= len(order.Feeds) {
		return nil
	}
	keys := make([]string, 0, len(query))
	seen := make(map[string]bool, len(query))
	add := func(fragment queryFragment) {
		if len(fragment.Loader.Query) == 0 {
			return
		}
		fields, _ := rawFields(fragment.Loader.Query)
		for _, field := range fields {
			key := field.name
			if _, present := query[key]; present && !seen[key] {
				seen[key] = true
				keys = append(keys, key)
			}
		}
	}
	add(order.Snippets["_"])
	for _, name := range stringArray(feed["use"]) {
		add(order.Snippets[name])
	}
	add(order.Feeds[index])
	// JavaScript enumeration visits canonical array indices before other keys.
	rank := func(s string) uint64 {
		if n, err := strconv.ParseUint(s, 10, 32); err == nil && strconv.FormatUint(n, 10) == s {
			return n
		}
		return 1<<32 - 1
	}
	slices.SortStableFunc(keys, func(a, b string) int { return cmp.Compare(rank(a), rank(b)) })
	return keys
}

type feedTrace struct {
	origins Object
	omitted []string
}

func (trace *feedTrace) clear(path string) {
	for key := range trace.origins {
		if key == path || strings.HasPrefix(key, path+"/") {
			delete(trace.origins, key)
		}
	}
}
func pointerKey(value string) string {
	return strings.ReplaceAll(strings.ReplaceAll(value, "~", "~0"), "/", "~1")
}

// Objects merge recursively. Every replacement and omission acts only on the
// expanded copy, so sibling Feeds can safely reuse the same snippets.
func expandFeedConfig(feed, snippets Object, trace *feedTrace) Object {
	result := Object{}
	var merge func(Object, Object, string, string)
	merge = func(dst, src Object, origin, path string) {
		for key, value := range src {
			if path == "" && (key == "use" || key == "omit" || key == "id") {
				continue
			}
			next := "/"
			if trace != nil {
				next = path + "/" + pointerKey(key)
				if previous, exists := dst[key]; exists {
					_, merging := previous.(Object)
					_, nested := value.(Object)
					if !merging || !nested {
						trace.clear(next)
					}
				}
			}
			if nested, ok := value.(Object); ok {
				child, exists := dst[key].(Object)
				if !exists {
					child = Object{}
					dst[key] = child
					if trace != nil && len(nested) == 0 {
						trace.origins[next] = origin
					}
				}
				if trace != nil && len(nested) > 0 {
					delete(trace.origins, next)
				}
				merge(child, nested, origin, next)
			} else {
				dst[key] = value
				if trace != nil {
					trace.origins[next] = origin
				}
			}
		}
	}
	merge(result, object(snippets["_"]), "snippets._", "")
	for _, name := range stringArray(feed["use"]) {
		merge(result, object(snippets[name]), "snippets."+name, "")
	}
	merge(result, feed, "feed", "")
	for _, path := range stringArray(feed["omit"]) {
		parent := result
		keys := strings.Split(path, ".")
		for _, key := range keys[:len(keys)-1] {
			parent, _ = parent[key].(Object)
		}
		key := keys[len(keys)-1]
		if _, present := parent[key]; present {
			delete(parent, key)
			if trace != nil {
				for i, key := range keys {
					keys[i] = pointerKey(key)
				}
				pointer := "/" + strings.Join(keys, "/")
				trace.clear(pointer)
				trace.omitted = append(trace.omitted, pointer)
			}
		}
	}
	return result
}

func (source *Source) compile(ctx context.Context, definition []byte) error {
	return source.compileManifest(ctx, definition, false)
}

func (source *Source) compileManifest(ctx context.Context, definition []byte, checkRoutes bool) error {
	manifest, err := parseSourceManifest(source.ID, definition)
	if err != nil {
		return err
	}
	// Only installed Sources have a module directory. Inline definitions
	// never gain filesystem access through their supplied Source ID.
	var modules sourceModulePaths
	if source.Directory != "" {
		modules, err = sourceModules(manifest, source.Directory)
		if err != nil {
			return err
		}
	}
	baseURL := text(manifest["baseUrl"])
	identity := maps.Clone(manifest)
	delete(identity, "feeds")
	delete(identity, "snippets")
	if icon, ok := identity["icon"].(string); ok {
		address, err := resolveSourceURL(icon, baseURL)
		identity["icon"] = address
		if err != nil {
			return err
		}
	}
	var order queryOrder
	if bytes.Contains(definition, []byte(`"query"`)) {
		if err := json.Unmarshal(definition, &order); err != nil {
			return err
		}
	}
	feeds := array(manifest["feeds"])
	loaders := make(map[string]*sourceLoader, len(feeds))
	for index, entry := range feeds {
		if err := ctx.Err(); err != nil {
			return err
		}
		feed := object(entry)
		id := source.ID + ":" + text(feed["id"])
		config := expandFeedConfig(feed, object(manifest["snippets"]), nil)
		if err := validateExpandedFeed(id, index, feed, object(manifest["snippets"]), config); err != nil {
			return err
		}
		if err := validateFeedConfig(ctx, config); err != nil {
			return fmt.Errorf("Invalid Feed '%s': %w", id, err)
		}
		loader := object(config["loader"])
		if keys := order.keys(index, feed, object(loader["query"])); len(keys) > 0 {
			loader["queryKeys"] = keys
		}
		plan, err := compileSourceLoader(config, baseURL)
		if err != nil {
			return fmt.Errorf("Invalid Feed '%s': %w", id, err)
		}
		if checkRoutes {
			if err := plan.validateStaticRoute(id, loader); err != nil {
				return fmt.Errorf("%s.loader.url: %w", id, err)
			}
		}
		loaders[id] = plan
		delete(config, "loader")
		config["id"], config["source"] = id, identity
		if config["version"] == nil {
			config["version"] = float64(2)
		}
		metadata := normalizeFeedInformation(object(config["metadata"]))
		if name := strings.TrimSpace(text(config["name"])); name != "" {
			config["name"] = name
			if metadata["title"] == nil {
				metadata["title"] = []any{name}
			}
		}
		config["metadata"] = metadata
	}
	source.Definition = definition
	source.identity = identity
	source.Modules = modules
	source.Feeds = loaders
	return nil
}
