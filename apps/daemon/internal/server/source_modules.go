package server

import (
	"fmt"
	"strings"

	"github.com/MoeForge/moego/json"
)

// Resolve manifest references without evaluating any author code. Import-time
// dependencies are recorded by the execution's existing module loader.
func sourceModules(definition json.RawMessage, directory string) (map[string]string, error) {
	var manifest struct {
		Snippets map[string]struct {
			Loader map[string]json.RawMessage `json:"loader"`
		} `json:"snippets"`
		Feeds []struct {
			Loader map[string]json.RawMessage `json:"loader"`
		} `json:"feeds"`
	}
	if err := json.Unmarshal(definition, &manifest); err != nil {
		return nil, err
	}
	modules := map[string]string{}
	loaders := []map[string]json.RawMessage{}
	for _, snippet := range manifest.Snippets {
		loaders = append(loaders, snippet.Loader)
	}
	for _, feed := range manifest.Feeds {
		loaders = append(loaders, feed.Loader)
	}
	for _, loader := range loaders {
		for _, kind := range []string{"load", "request"} {
			raw, exists := loader[kind]
			if !exists {
				continue
			}
			var reference string
			if err := json.Unmarshal(raw, &reference); err != nil {
				return nil, fmt.Errorf("Invalid Source %s reference: %w", kind, err)
			}
			module, export, found := strings.Cut(reference, "#")
			if !found || export == "" || strings.Contains(export, "#") {
				return nil, invalid("Source callbacks must use ./module.js#exportName")
			}
			if !strings.HasPrefix(module, "./") {
				return nil, invalid("Source modules must use a relative ./ path")
			}
			path, err := safeFile(directory, strings.TrimPrefix(module, "./"))
			if err != nil {
				return nil, fmt.Errorf("Invalid Source module %q: %w", module, err)
			}
			modules[module] = path
		}
	}
	return modules, nil
}
