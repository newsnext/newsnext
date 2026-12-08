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
	write := func(name, route string, duplicate bool) {
		t.Helper()
		rule := fmt.Sprintf(`{"host":"*.example.test","pathPrefix":%q,"transport":"extension.background"}`, route)
		rules := rule
		if duplicate {
			rules += "," + rule
		}
		body := fmt.Sprintf(`{"title":"Images","color":"blue","feeds":[{"id":"feed","network":[%s],"loader":{"type":"rss","url":"https://example.test/feed"}}]}`, rules)
		if err := os.WriteFile(filepath.Join(root, name+".json"), []byte(body), 0600); err != nil {
			t.Fatal(err)
		}
	}
	write("first", "/feed/", false)
	write("second", "/feed/", false)
	if sources, feeds, err := ValidateSources(context.Background(), root, resources); err != nil || sources != 2 || feeds != 2 {
		t.Fatal("Independent Feed rules conflicted", sources, feeds, err)
	}
	write("second", "/feed/", true)
	if _, _, err := ValidateSources(context.Background(), root, resources); err == nil || !strings.Contains(err.Error(), "duplicate request selector") {
		t.Fatal("Duplicate rules were accepted", err)
	}
}
