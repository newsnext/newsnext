//go:build !darwin

package app

func connectWidgets(string, nativeRPC) {}
func refreshWidgets(string, string)    {}
func stopWidgets()                     {}
