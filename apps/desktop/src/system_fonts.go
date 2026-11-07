package main

import (
	"strings"

	"github.com/egoist/mygo/ui"
)

func (d *Desktop) GetFontFamilies() []string {
	families := []string{}
	for _, family := range ui.FontFamilies() {
		if !family.Registered && family.Name != "" && !strings.HasPrefix(family.Name, ".") {
			families = append(families, family.Name)
		}
	}
	return families
}
