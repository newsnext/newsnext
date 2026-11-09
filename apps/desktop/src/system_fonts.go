package main

import (
	"strings"

	"github.com/egoist/mygo/ui"
)

func systemFontFamilies() []string {
	families := []string{}
	for _, family := range ui.FontFamilies() {
		if !family.Registered && family.Name != "" && !strings.HasPrefix(family.Name, ".") {
			families = append(families, family.Name)
		}
	}
	return families
}
