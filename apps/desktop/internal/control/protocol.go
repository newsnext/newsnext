// Package control declares native control status and desktop connections.
// Business requests and events travel directly between the Web UI and the Go server over HTTP/SSE.
package control

import (
	daemonprotocol "newsnext/server/protocol"
)

//go:generate go run ../../tools/control

type Connection = daemonprotocol.Connection

type Status struct {
	Resources       string `json:"resources"`
	PID             int    `json:"pid"`
	DaemonPID       int    `json:"daemonPid"`
	WindowVisible   bool   `json:"windowVisible"`
	WindowState     string `json:"windowState"`
	TrayVisible     bool   `json:"trayVisible"`
	SettingsVisible bool   `json:"settingsVisible"`
	Backend         string `json:"backend"`
	Frontend        string `json:"frontend"`
	BackendState    string `json:"backendState"`
	BackendError    string `json:"backendError"`
}
