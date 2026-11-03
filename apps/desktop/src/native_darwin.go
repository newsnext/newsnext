package main

import (
	"log"
	"path/filepath"
	"sync"

	"github.com/ebitengine/purego"
)

var nativeWebView struct {
	once         sync.Once
	enable       func()
	userAgent    func() string
	prepareRadar func(uintptr)
}

// These helpers are called on mygo's main thread.
func loadNativeWebView(resources string) bool {
	nativeWebView.once.Do(func() {
		handle, err := purego.Dlopen(filepath.Join(resources, "native", "webview.dylib"), purego.RTLD_NOW|purego.RTLD_LOCAL)
		if err != nil {
			log.Printf("Native WebView: %v", err)
			return
		}
		purego.RegisterLibFunc(&nativeWebView.enable, handle, "newsnextEnableHighRefreshRate")
		purego.RegisterLibFunc(&nativeWebView.userAgent, handle, "newsnextPeekUserAgentSuffix")
		purego.RegisterLibFunc(&nativeWebView.prepareRadar, handle, "newsnextPrepareRadarWindow")
	})
	return nativeWebView.enable != nil
}

func prepareRadarWindow(resources string, handle uintptr) {
	if loadNativeWebView(resources) {
		nativeWebView.prepareRadar(handle)
	}
}

func peekUserAgentSuffix(resources string) string {
	if !loadNativeWebView(resources) {
		return ""
	}
	return nativeWebView.userAgent()
}

func configureWebView(resources string) {
	if loadNativeWebView(resources) {
		nativeWebView.enable()
	}
}
