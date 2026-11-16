//go:build !darwin

package app

func configureWebView(string) {}

func peekUserAgentSuffix(string) string { return "" }
