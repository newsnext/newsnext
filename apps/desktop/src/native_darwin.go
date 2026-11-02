package main

import (
	"log"
	"path/filepath"
	"sync"

	"github.com/ebitengine/purego"
	"github.com/egoist/mygo"
)

var nativeWebView struct {
	once      sync.Once
	enable    func()
	prepare   func(uintptr, float64) int32
	present   func(uintptr, float64, float64, float64)
	userAgent func() string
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
		purego.RegisterLibFunc(&nativeWebView.prepare, handle, "newsnextPreparePeek")
		purego.RegisterLibFunc(&nativeWebView.present, handle, "newsnextSetPeekPresentation")
		purego.RegisterLibFunc(&nativeWebView.userAgent, handle, "newsnextPeekUserAgentSuffix")
	})
	return nativeWebView.prepare != nil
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

func preparePeekWindow(resources string, window *mygo.Window, radius float64) bool {
	if !loadNativeWebView(resources) {
		return false
	}
	count := nativeWebView.prepare(window.NativeHandle(), radius)
	if count != 1 {
		log.Printf("Peek WebView clipping: expected one view, configured %d", count)
	}
	return count == 1
}

func setPeekPresentation(window *mygo.Window, scale, opacity, backdropOpacity float64) {
	nativeWebView.present(window.NativeHandle(), scale, opacity, backdropOpacity)
}
