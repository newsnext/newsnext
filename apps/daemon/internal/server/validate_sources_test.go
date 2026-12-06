package server

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestValidateSourcesKeepsNetworkRulesLocalToFeed(t *testing.T) {
	root := t.TempDir()
	resources, _ := filepath.Abs("../../dist")
	write := func(name, referer string, duplicate bool) {
		t.Helper()
		rule := fmt.Sprintf(`{"action":{"transport":"extension.background","setRequestHeaders":{"Referer":%q}},"condition":{"requestDomains":["example.test"]}}`, referer)
		rules := rule
		if duplicate {
			rules += "," + rule
		}
		body := fmt.Sprintf(`{"title":"Images","color":"blue","feeds":[{"id":"feed","network":[%s],"loader":{"type":"rss","url":"https://example.test/feed"}}]}`, rules)
		if err := os.WriteFile(filepath.Join(root, name+".json"), []byte(body), 0600); err != nil {
			t.Fatal(err)
		}
	}
	write("first", "https://first.test/", false)
	write("second", "https://second.test/", false)
	if sources, feeds, err := ValidateSources(context.Background(), root, resources); err != nil || sources != 2 || feeds != 2 {
		t.Fatal("Independent Feed rules conflicted", sources, feeds, err)
	}
	write("second", "https://second.test/", true)
	if _, _, err := ValidateSources(context.Background(), root, resources); err == nil || !strings.Contains(err.Error(), "duplicate network condition") {
		t.Fatal("Duplicate rules were accepted", err)
	}
}
