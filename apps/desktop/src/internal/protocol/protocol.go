// Package protocol declares native control status and the bounded child lifecycle channel.
// Business requests and events travel directly between the Web UI and the Go server over HTTP/SSE.
package protocol

import "newsnext/server/lifecycle"

//go:generate go run ../../tools/protocol

type Connection = lifecycle.Connection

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

type Message = lifecycle.Message
