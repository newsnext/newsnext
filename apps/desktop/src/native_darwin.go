package main

import (
	"log"
	"path/filepath"
	"sync"

	"github.com/ebitengine/purego"
	"github.com/egoist/mygo"
)

var webViewPreferences struct {
	once   sync.Once
	enable func() int32
}

// Preserve the existing ProMotion preference without routing native work through Bun.
func configureWebView(resources string) {
	webViewPreferences.once.Do(func() {
		handle, err := purego.Dlopen(filepath.Join(resources, "native", "webview-preferences.dylib"), purego.RTLD_NOW|purego.RTLD_LOCAL)
		if err != nil {
			log.Printf("WebView preferences: %v", err)
			return
		}
		purego.RegisterLibFunc(&webViewPreferences.enable, handle, "newsnextEnableHighRefreshRate")
	})
	if webViewPreferences.enable != nil {
		mygo.RunOnMain(func() { webViewPreferences.enable() })
	}
}
