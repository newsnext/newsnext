package app

import (
	"testing"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

func TestSettingsFieldEditing(t *testing.T) {
	value, submitted := ui.NewSignal(""), false
	tester := ui.NewTester(func() {
		ui.Column().Style(s.Padding(12)).Children(func() {
			field := settingsField("webPort", value).OnSubmit(func() { submitted = true })
			field.Style(s.Width(180))
		})
	}, 240, 80)
	t.Cleanup(tester.Close)
	if err := tester.Click(settingsText("webPort")); err != nil {
		t.Fatal(err)
	}
	tester.Type("7444")
	tester.Key(0, ui.KeyEnter)
	if value.Peek() != "7444" || !submitted {
		t.Fatal("the styled field lost text editing or submission")
	}
}

func TestSettingsCheckboxInput(t *testing.T) {
	checked, disabled := ui.NewSignal(false), ui.NewSignal(false)
	tester := ui.NewTester(func() {
		ui.Column().Style(s.Width(s.Fill), s.Height(s.Fill), s.Padding(12)).Disabled(disabled).Children(func() {
			settingsCheckbox("boards", checked)
		})
	}, 240, 80)
	t.Cleanup(tester.Close)
	if err := tester.Click(settingsText("boards")); err != nil {
		t.Fatal(err)
	}
	if !checked.Peek() {
		t.Fatal("clicking the checkbox label did not select it")
	}
	tester.Key(0, ui.KeySpace)
	if checked.Peek() {
		t.Fatal("Space did not toggle the focused checkbox")
	}
	disabled.Set(true)
	tester.Frame()
	tester.ClickAt(ui.Point{X: 20, Y: 25})
	tester.Key(0, ui.KeySpace)
	if checked.Peek() {
		t.Fatal("disabled settings allowed selection")
	}
}
