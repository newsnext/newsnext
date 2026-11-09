package main

import (
	"testing"

	"github.com/egoist/mygo/ui"
)

func TestSettingsFieldEditing(t *testing.T) {
	value, submitted := "", false
	tester := ui.NewTester(func(c *ui.Context) {
		ui.Column(c).Padding(12).Children(func() {
			field := settingsField(c, "webPort", &value).Width(180)
			submitted = submitted || field.Submitted()
		})
	}, 240, 80)
	if err := tester.Click(settingsText("webPort")); err != nil {
		t.Fatal(err)
	}
	tester.Type("7444")
	tester.Key(0, ui.KeyEnter)
	if value != "7444" || !submitted {
		t.Fatal("the styled field lost text editing or submission")
	}
}

func TestSettingsCheckboxInput(t *testing.T) {
	checked, disabled := false, false
	tester := ui.NewTester(func(c *ui.Context) {
		ui.Column(c).Fill().Padding(12).Disabled(disabled).Children(func() {
			settingsCheckbox(c, "boards", &checked)
		})
	}, 240, 80)
	if err := tester.Click(settingsText("boards")); err != nil {
		t.Fatal(err)
	}
	if !checked {
		t.Fatal("clicking the checkbox label did not select it")
	}
	tester.Key(0, ui.KeySpace)
	if checked {
		t.Fatal("Space did not toggle the focused checkbox")
	}
	disabled = true
	tester.Frame()
	tester.ClickAt(20, 25)
	tester.Key(0, ui.KeySpace)
	if checked {
		t.Fatal("disabled settings allowed selection")
	}
}
