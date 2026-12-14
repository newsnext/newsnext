//go:build windows

package server

import (
	"net"
	"time"

	"github.com/Microsoft/go-winio"
)

func listenEndpoint(endpoint string) (net.Listener, error) {
	return winio.ListenPipe(endpoint, &winio.PipeConfig{SecurityDescriptor: "D:P(A;;GA;;;OW)"})
}
func dialEndpoint(endpoint string) (net.Conn, error) {
	timeout := 10 * time.Second
	return winio.DialPipe(endpoint, &timeout)
}
