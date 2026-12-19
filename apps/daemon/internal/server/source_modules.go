package server

import (
	"fmt"
	"strings"
)

type sourceModulePaths map[string]string

func (modules sourceModulePaths) add(directory string, loader Object) error {
	for _, kind := range []string{"load", "request"} {
		value, exists := loader[kind]
		if !exists {
			continue
		}
		module, export, found := strings.Cut(text(value), "#")
		if !found || export == "" || strings.Contains(export, "#") {
			return invalid("Source callbacks must use ./module.js#exportName")
		}
		if !strings.HasPrefix(module, "./") {
			return invalid("Source modules must use a relative ./ path")
		}
		if modules[module] != "" {
			continue
		}
		path, err := safeFile(directory, strings.TrimPrefix(module, "./"))
		if err != nil {
			return fmt.Errorf("Invalid Source module %q: %w", module, err)
		}
		modules[module] = path
	}
	return nil
}

// Resolve manifest references without evaluating any author code. Import-time
// dependencies are recorded by the execution's existing module loader.
func sourceModules(manifest Object, directory string) (sourceModulePaths, error) {
	modules := sourceModulePaths{}
	for _, snippet := range object(manifest["snippets"]) {
		if err := modules.add(directory, object(object(snippet)["loader"])); err != nil {
			return nil, err
		}
	}
	for _, feed := range array(manifest["feeds"]) {
		if err := modules.add(directory, object(object(feed)["loader"])); err != nil {
			return nil, err
		}
	}
	return modules, nil
}
