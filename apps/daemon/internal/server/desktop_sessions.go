package server

import (
	"errors"
	daemonprotocol "newsnext/server/protocol"
	daemonruntime "newsnext/server/runtime"
	"os"
	"path/filepath"
	"strings"

	"github.com/MoeForge/moego/json"
)

func (s *Server) serverInfo() daemonprotocol.Info {
	return daemonprotocol.Info{Version: daemonprotocol.ProtocolVersion, CLIVersion: daemonprotocol.CLIProtocolVersion, Root: s.Config.Root, Database: s.Config.Database, Endpoint: s.Config.Endpoint, Resources: s.Config.RuntimeDirectory, PID: os.Getpid()}
}
func (s *Server) desktopConnection(peer *Peer) (daemonprotocol.Connection, error) {
	peer.mu.Lock()
	credential := peer.desktopToken
	peer.mu.Unlock()
	s.mu.Lock()
	valid := credential != "" && s.desktops[credential] == peer
	s.mu.Unlock()
	if !valid {
		return daemonprotocol.Connection{}, fail("DESKTOP_SESSION_REQUIRED", "Register a desktop session first")
	}
	return daemonprotocol.Connection{Backend: s.URL(), Token: credential, Root: s.Config.Root, Endpoint: s.Config.Endpoint, Frontend: "mygo://localhost/", PID: os.Getpid()}, nil
}
func (s *Server) connectDesktop(peer *Peer, input json.RawMessage) (any, error) {
	var params struct {
		Version int `json:"version"`
	}
	if json.Unmarshal(input, &params) != nil || params.Version != daemonprotocol.ProtocolVersion {
		return nil, fail("PROTOCOL_INCOMPATIBLE", "Desktop/server protocol mismatch; restart the server")
	}
	if _, err := os.Stat(filepath.Join(s.Config.WebDirectory, "index.html")); err != nil {
		return nil, fail("PAGE_MISSING", "The NewsNext page is missing. Rebuild the app.")
	}
	peer.mu.Lock()
	if peer.ctx.Err() != nil {
		peer.mu.Unlock()
		return nil, peer.ctx.Err()
	}
	if peer.desktopToken != "" {
		peer.mu.Unlock()
		return s.desktopConnection(peer)
	}
	credential, err := token()
	if err != nil {
		peer.mu.Unlock()
		return nil, err
	}
	s.mu.Lock()
	if len(s.desktops) >= 16 {
		s.mu.Unlock()
		peer.mu.Unlock()
		return nil, fail("RPC_OVERLOADED", "Too many desktop sessions")
	}
	peer.desktopToken = credential
	s.desktops[credential] = peer
	s.mu.Unlock()
	peer.mu.Unlock()
	events, unsubscribe := s.Subscribe()
	go func() {
		defer unsubscribe()
		for {
			select {
			case event, ok := <-events:
				if !ok {
					return
				}
				if event.Name == webServerChanged {
					if c, err := s.desktopConnection(peer); err == nil {
						if peer.Notify("desktop.connection", c) != nil {
							return
						}
					}
				}
			case <-peer.ctx.Done():
				return
			}
		}
	}()
	return s.desktopConnection(peer)
}
func (s *Server) releaseDesktop(peer *Peer) {
	peer.mu.Lock()
	credential := peer.desktopToken
	peer.desktopToken = ""
	peer.mu.Unlock()
	s.mu.Lock()
	delete(s.desktops, credential)
	s.mu.Unlock()
}
func (s *Server) desktopAuthorized(credential string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return credential != "" && s.desktops[credential] != nil
}
func (s *Server) publishServerInfo() error {
	previous, _ := daemonruntime.ReadInfo(s.Config.Root)
	path := daemonruntime.InfoPath(s.Config.Root)
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return err
	}
	body, err := json.Marshal(s.serverInfo())
	if err != nil {
		return err
	}
	file, err := os.CreateTemp(filepath.Dir(path), ".server-*.json")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	_, writeErr := file.Write(body)
	if err = errors.Join(writeErr, file.Close()); err != nil {
		return err
	}
	if err := os.Rename(file.Name(), path); err != nil {
		return err
	}
	directory := filepath.Join(s.Config.Root, "runtime", "server")
	if previous.Resources != s.Config.RuntimeDirectory && filepath.Dir(previous.Resources) == directory && strings.HasPrefix(filepath.Base(previous.Resources), "snapshot-") {
		// Never delete an installed App, standalone build, or the selected runtime.
		_ = os.RemoveAll(previous.Resources)
	}
	return nil
}
