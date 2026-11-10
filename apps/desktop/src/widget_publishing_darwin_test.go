package main

import "testing"

func TestDevelopmentSkipsWidgetPublishing(t *testing.T) {
	t.Setenv("MYGO_DEV", "")
	t.Setenv("MYGO_ENV", "development")
	previous := nativeWidgets.connect
	defer func() { nativeWidgets.connect = previous }()
	connected := false
	nativeWidgets.connect = func(string, string) { connected = true }
	connectWidgets(t.TempDir(), nativeRPC{})
	if connected {
		t.Fatal("daily development connected the WidgetKit publisher")
	}
}
