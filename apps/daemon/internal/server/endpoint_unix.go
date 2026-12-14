//go:build !windows

package server

import (
	"net"
	"time"
)

func listenEndpoint(endpoint string) (net.Listener, error) { return net.Listen("unix", endpoint) }
func dialEndpoint(endpoint string) (net.Conn, error) {
	return net.DialTimeout("unix", endpoint, 10*time.Second)
}
