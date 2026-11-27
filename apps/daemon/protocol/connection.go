// Package protocol defines the local server contracts.
package protocol

type Connection struct {
	Backend  string `json:"backend"`
	Token    string `json:"token"`
	Root     string `json:"root"`
	Endpoint string `json:"endpoint"`
	Frontend string `json:"frontend"`
	PID      int    `json:"pid"`
}

// ProtocolVersion changes only when the desktop/server contract becomes incompatible.
const ProtocolVersion = 1

// CLIProtocolVersion changes when a local CLI business request or response
// becomes incompatible. Version 1 predates its advertisement in server.info.
const CLIProtocolVersion = 1

// These lifecycle calls and the Info fields used for ownership checks remain
// compatible across application protocol versions.
const (
	ServerInfoMethod     = "server.info"
	ServerShutdownMethod = "server.shutdown"
)

const MaxFrameBytes = 1 << 20

type Info struct {
	Version    int    `json:"version"`
	CLIVersion int    `json:"cliVersion"`
	Root       string `json:"root"`
	Database   string `json:"database"`
	Endpoint   string `json:"endpoint"`
	Resources  string `json:"resources"`
	PID        int    `json:"pid"`
}
