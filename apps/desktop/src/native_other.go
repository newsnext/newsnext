//go:build !darwin

package main

import "github.com/egoist/mygo"

func configureWebView(string) {}

func peekUserAgentSuffix(string) string { return "" }

func preparePeekWindow(string, *mygo.Window, float64) bool { return false }

func setPeekPresentation(*mygo.Window, float64, float64, float64) {}
