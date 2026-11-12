package server

import (
	"strings"
	"testing"
)

func TestWidgetHTMLIncludesThemeBridge(t *testing.T) {
	for _, head := range []string{"", `<link rel="stylesheet" href="/widgets/newsnext.css">`} {
		body, err := rewriteWidgetHTML([]byte("<html><head>" + head + "</head><body></body></html>"))
		if err != nil {
			t.Fatal(err)
		}
		if strings.Count(string(body), `/widgets/newsnext.css`) != 1 || strings.Count(string(body), `<script src="/widgets/theme.js"></script>`) != 1 {
			t.Fatalf("missing or duplicate Widget resources: %s", body)
		}
	}
}
