package server

import (
	"maps"
	"slices"
)

const maxDependencyInputs = 64

// Inputs can select different dynamic imports, even with identical parameters.
// Retain every observed branch until the owner's code generation changes.
func recordDependencyGraph(graphs map[string]map[string]string, order []string, key string, observed map[string]string) (map[string]map[string]string, []string, bool) {
	next := maps.Clone(graphs)
	if next == nil {
		next = map[string]map[string]string{}
	}
	dependencies := maps.Clone(next[key])
	if dependencies == nil {
		dependencies = map[string]string{}
	}
	maps.Copy(dependencies, observed)
	next[key] = dependencies
	order = slices.DeleteFunc(slices.Clone(order), func(value string) bool { return value == key })
	order = append(order, key)
	evicted := len(order) > maxDependencyInputs
	if evicted {
		delete(next, order[0])
		order = order[1:]
	}
	return next, order, evicted
}

func combineDependencyGraphs(base map[string]string, graphs map[string]map[string]string) map[string]string {
	result := maps.Clone(base)
	if result == nil {
		result = map[string]string{}
	}
	for _, dependencies := range graphs {
		for path, hash := range dependencies {
			if previous, ok := result[path]; ok && previous != hash {
				// A conflict invalidates the generation regardless of map order.
				hash = "changed"
			}
			result[path] = hash
		}
	}
	return result
}
