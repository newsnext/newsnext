package main

import (
	"context"
	"log"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"

	"github.com/egoist/mygo"
)

func main() {
	ctx, cancel := context.WithCancel(context.Background())
	a := &desktopApp{requested: os.Getenv("NEWSNEXT_DESKTOP_BACKGROUND") != "1", zoom: 1, state: "closed", cancel: cancel, started: make(chan struct{})}
	a.backend = newBackend(a.control)
	a.useUpdater()
	mygo.Bind(&Desktop{a})
	if os.Getenv("MYGO_GENERATE") == "" {
		resources, err := configurePaths()
		if err != nil {
			log.Fatal(err)
		}
		a.resources = resources
	}
	mygo.App.OnLocaleChanged(func(string) {
		if !mygo.App.IsReady() {
			return
		}
		a.makeMenu()
		if a.tray != nil {
			a.tray.Destroy()
			a.tray = nil
			a.makeTray()
		}
	})
	mygo.App.OnWindowAllClosed(a.syncDock)
	mygo.App.OnActivate(func(visible bool) {
		if !visible {
			a.showWindow()
		}
	})
	mygo.App.OnBeforeQuit(a.beforeQuit)
	mygo.App.OnWillQuit(func(*mygo.QuitEvent) {
		if a.tray != nil {
			a.tray.Destroy()
			a.tray = nil
		}
	})
	mygo.App.OnQuit(a.waitForShutdown)
	mygo.App.WhenReady(func() {
		if err := mygo.Protocol.Handle("mygo", mygo.FileServer(os.DirFS(filepath.Join(a.resources, "app", "daemon", "web")))); err != nil {
			log.Print(err)
			close(a.started)
			a.quit(false)
			return
		}
		if !a.requested {
			mygo.App.Dock.Hide()
		}
		a.makeMenu()
		go a.start(ctx)
	})
	signals := make(chan os.Signal, 1)
	signal.Notify(signals, syscall.SIGTERM, syscall.SIGINT)
	go func() { <-signals; mygo.RunOnMain(func() { a.quit(false) }) }()
	if err := mygo.App.Run(); err != nil {
		log.Fatal(err)
	}
	signal.Stop(signals)
	cancel()
}
