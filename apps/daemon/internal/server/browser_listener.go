package server

import (
	"context"
	"net"
	"net/http"
	"strings"
	"time"
)

// The private listener remains loopback-only even when LAN Web access is rebound.
func (w *webServer) startBrowserHTTP() error {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return err
	}
	w.browserURL = "http://" + listener.Addr().String()
	w.browserServer = &http.Server{ReadHeaderTimeout: 15 * time.Second, IdleTimeout: 15 * time.Second, MaxHeaderBytes: 64 << 10, BaseContext: func(net.Listener) context.Context { return w.app.ctx }, Handler: http.HandlerFunc(func(response http.ResponseWriter, request *http.Request) {
		response.Header().Set("X-Content-Type-Options", "nosniff")
		if request.Host != listener.Addr().String() {
			response.WriteHeader(403)
			return
		}
		if strings.HasPrefix(request.URL.Path, "/api/browser/") {
			w.browserAPI(response, request)
			return
		}
		if request.URL.Path == "/api/fetch" {
			w.sdkFetch(response, request)
			return
		}
		response.WriteHeader(404)
	})}
	go w.browserServer.Serve(listener)
	return nil
}
