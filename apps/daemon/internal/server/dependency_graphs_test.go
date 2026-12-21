package server

import (
	"fmt"
	"testing"
)

func TestDependencyGraphsRetainBranchesAndBoundInputs(t *testing.T) {
	graphs, order, _ := recordDependencyGraph(nil, nil, "input", map[string]string{"a.js": "a"})
	graphs, order, _ = recordDependencyGraph(graphs, order, "input", map[string]string{"b.js": "b"})
	if len(graphs["input"]) != 2 {
		t.Fatal("Identical input lost a previously observed dynamic branch")
	}
	for index := range maxDependencyInputs {
		var evicted bool
		graphs, order, evicted = recordDependencyGraph(graphs, order, fmt.Sprint(index), map[string]string{"path": "hash"})
		if evicted != (index == maxDependencyInputs-1) {
			t.Fatal("Input eviction was not reported at the bound")
		}
	}
	if len(graphs) != maxDependencyInputs || len(order) != maxDependencyInputs || graphs["input"] != nil {
		t.Fatal("Dependency inputs were not bounded")
	}
}

func TestWidgetDependenciesRejectMixedVersions(t *testing.T) {
	inputs := map[string]string{"shared.js": "first"}
	mergeDependencies(inputs, map[string]string{"shared.js": "second", "helper.js": "same"})
	mergeDependencies(inputs, map[string]string{"shared.js": "second", "helper.js": "same"})
	if inputs["helper.js"] != "same" || dependenciesMatch(inputs, map[string]string{"shared.js": "second", "helper.js": "same"}) {
		t.Fatal("Mixed module versions were accepted for snapshot reuse", inputs)
	}
}
