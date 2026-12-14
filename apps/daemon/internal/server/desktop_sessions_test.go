package server

import (
	"context"
	daemonprotocol "newsnext/server/protocol"
	daemonruntime "newsnext/server/runtime"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func authorizeTestDesktop(app *Server, credential string) {
	app.mu.Lock()
	app.desktops[credential] = &Peer{}
	app.mu.Unlock()
}

func TestDesktopSessionsAreIndependentOfServerLifetime(t *testing.T) {
	t.Setenv("NEWSNEXT_WEB_PORT", "0")
	t.Setenv("NEWSNEXT_WEB_HOST", "127.0.0.1")
	root := t.TempDir()
	web := t.TempDir()
	if err := os.WriteFile(filepath.Join(web, "index.html"), []byte("page"), 0600); err != nil {
		t.Fatal(err)
	}
	resources, _ := filepath.Abs("../../dist")
	app, err := Start(Options{Root: root, Resources: resources, WebDirectory: web, Create: true})
	if err != nil {
		t.Fatal(err)
	}
	defer app.Close(context.Background())
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	first, info, err := daemonruntime.Connect(ctx, root, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer first.Close()
	second, _, err := daemonruntime.Connect(ctx, root, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer second.Close()
	var a, b daemonprotocol.Connection
	if err := first.Call(ctx, "desktop.connect", Object{"version": daemonprotocol.ProtocolVersion}, &a); err != nil {
		t.Fatal(err)
	}
	if err := second.Call(ctx, "desktop.connect", Object{"version": daemonprotocol.ProtocolVersion}, &b); err != nil {
		t.Fatal(err)
	}
	if a.Token == "" || b.Token == a.Token {
		t.Fatal("desktop clients shared a credential")
	}
	if err := first.Call(ctx, "desktop.connect", Object{"version": daemonprotocol.ProtocolVersion}, &a); err != nil {
		t.Fatal(err)
	}
	if app.desktopAuthorized(a.Token) == false || app.desktopAuthorized(b.Token) == false {
		t.Fatal("active sessions unauthorized")
	}
	first.Close()
	for app.desktopAuthorized(a.Token) {
		select {
		case <-ctx.Done():
			t.Fatal("closed desktop session was not revoked")
		case <-time.After(time.Millisecond):
		}
	}
	if !app.desktopAuthorized(b.Token) {
		t.Fatal("closing one client revoked another")
	}
	var alive daemonprotocol.Info
	if err := second.Call(ctx, "server.info", Object{}, &alive); err != nil || alive.PID != info.PID {
		t.Fatal("client disconnect stopped server", err)
	}
	invalid, _, err := daemonruntime.Connect(ctx, root, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer invalid.Close()
	if err := invalid.Call(ctx, "desktop.connect", Object{"version": daemonprotocol.ProtocolVersion + 1}, nil); err == nil {
		t.Fatal("incompatible client was accepted")
	}
}
