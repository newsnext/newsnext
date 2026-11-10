package main

import (
	"log"
	"os"
	"path/filepath"
	"sync"

	"github.com/ebitengine/purego"
)

var nativeWidgets struct {
	once    sync.Once
	connect func(string, string)
	refresh func()
	stop    func()
}

// Called on MyGo's main thread with the existing shell-owned session.
func connectWidgets(resources string, rpc nativeRPC) {
	nativeWidgets.once.Do(func() {
		path := filepath.Join(resources, "native", "widgetkit.dylib")
		// Unpackaged development shells do not carry widgets.
		if _, err := os.Stat(filepath.Join(resources, "..", "PlugIns", "NewsNextLiveCard.appex")); err != nil {
			return
		}
		handle, err := purego.Dlopen(path, purego.RTLD_NOW|purego.RTLD_LOCAL)
		if err != nil {
			log.Printf("NewsNext widgets: %v", err)
			return
		}
		symbols := make([]uintptr, 0, 3)
		for _, name := range []string{"newsnextWidgetsConnect", "newsnextWidgetsRefresh", "newsnextWidgetsStop"} {
			symbol, err := purego.Dlsym(handle, name)
			if err != nil {
				log.Printf("NewsNext widgets: %v", err)
				return
			}
			symbols = append(symbols, symbol)
		}
		purego.RegisterFunc(&nativeWidgets.connect, symbols[0])
		purego.RegisterFunc(&nativeWidgets.refresh, symbols[1])
		purego.RegisterFunc(&nativeWidgets.stop, symbols[2])
	})
	if nativeWidgets.connect != nil {
		nativeWidgets.connect(rpc.backend, rpc.token)
	}
}

func refreshWidgets() {
	if nativeWidgets.refresh != nil {
		nativeWidgets.refresh()
	}
}

func stopWidgets() {
	if nativeWidgets.stop != nil {
		nativeWidgets.stop()
	}
}
