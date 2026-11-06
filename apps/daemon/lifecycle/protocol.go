// Package lifecycle defines the bounded desktop supervision channel.
package lifecycle

type Connection struct {
	Backend  string `json:"backend"`
	Token    string `json:"token"`
	Root     string `json:"root"`
	Endpoint string `json:"endpoint"`
	Frontend string `json:"frontend"`
	PID      int    `json:"pid"`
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
