package server

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestValidateSourcesReportsCombinedRuleConflicts(t *testing.T) {
	root := t.TempDir()
	resources, _ := filepath.Abs("../../dist")
	write := func(name, referer string, priority int) {
		t.Helper()
		body := fmt.Sprintf(`{"title":"Images","color":"blue","snippets":{"common":{"requestRules":[{"priority":%d,"action":{"type":"modifyHeaders","requestHeaders":[{"header":"Referer","operation":"set","value":%q}]},"condition":{"requestDomains":["example.test"]}}]}},"feeds":[{"use":["common"],"id":"feed","loader":{"type":"rss","url":"https://example.test/feed"}}]}`, priority, referer)
		if err := os.WriteFile(filepath.Join(root, name+".json"), []byte(body), 0600); err != nil {
			t.Fatal(err)
		}
	}
	write("first", "https://first.test/", 1)
	write("second", "https://second.test/", 1)
	if _, _, err := ValidateSources(context.Background(), root, resources); err == nil || !strings.Contains(err.Error(), "Invalid combined request rules") || !strings.Contains(err.Error(), "referer") {
		t.Fatal("Cross-Source conflict was not reported", err)
	}
	write("second", "https://second.test/", 2)
	if sources, feeds, err := ValidateSources(context.Background(), root, resources); err != nil || sources != 2 || feeds != 2 {
		t.Fatal("Explicit priorities were rejected", sources, feeds, err)
	}
}
