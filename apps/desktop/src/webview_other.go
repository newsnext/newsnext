//go:build !darwin

package main

func configureWebView(string) {}

func peekUserAgentSuffix(string) string { return "" }
