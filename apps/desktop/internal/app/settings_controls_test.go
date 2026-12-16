package app

import (
	"bytes"
	"testing"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

func TestSettingsFieldEditing(t *testing.T) {
	value, submitted := ui.NewSignal(""), false
	tester := ui.NewTester(func() {
		ui.Column().Style(s.Padding(12)).Children(func() {
			field := settingsField("webPort", value).OnSubmit(func() { submitted = true })
			field.Style(s.Width(72))
		})
	}, 240, 80)
	t.Cleanup(tester.Close)
	// A custom Draw handler can hide the text while the signal still updates.
	empty := bytes.Clone(tester.Image().Pix)
	value.Set("7332")
	tester.Frame()
	if bytes.Equal(empty, tester.Image().Pix) {
		t.Fatal("the port value was not painted")
	}
	value.Set("")
	tester.Frame()
	if err := tester.Click(settingsText("webPort")); err != nil {
		t.Fatal(err)
	}
	tester.Type("7444")
	tester.Key(0, ui.KeyEnter)
	if value.Peek() != "7444" || !submitted {
		t.Fatal("the styled field lost text editing or submission")
	}
}
