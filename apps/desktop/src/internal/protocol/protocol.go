// Package protocol declares native control status and the bounded child lifecycle channel.
// Business requests and events travel directly between the Web UI and Bun over HTTP/SSE.
package protocol

//go:generate go run ../../tools/protocol

type Connection struct {
	Backend  string `json:"backend"`
	Token    string `json:"token"`
	Root     string `json:"root"`
	Endpoint string `json:"endpoint"`
	Frontend string `json:"frontend"`
	PID      int    `json:"pid"`
}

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

// Message is a newline-delimited JSON frame, limited to 1 MiB in both directions.
// Kind is request, response, ready, connection, forwarded, or stopped.
type Message struct {
	Kind       string      `json:"kind"`
	ID         int         `json:"id,omitempty"`
	Method     string      `json:"method,omitempty"`
	Error      string      `json:"error,omitempty"`
	Connection *Connection `json:"connection,omitempty"`
	Explicit   bool        `json:"explicit,omitempty"`
	Owned      bool        `json:"owned,omitempty"`
}
