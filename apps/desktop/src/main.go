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
	a := &desktopApp{ctx: ctx, requested: os.Getenv("NEWSNEXT_DESKTOP_BACKGROUND") != "1", zoom: 1, state: "closed", cancel: cancel, started: make(chan struct{})}
	close(a.started)
	a.useUpdater()
	mygo.Bind(&Desktop{a})
	if os.Getenv("MYGO_GENERATE") == "" {
		resources, root, scheme, err := configurePaths()
		if err != nil {
			log.Fatal(err)
		}
		a.resources, a.root, a.connection.Root, a.deepLinkScheme = resources, root, root, scheme
		a.instance, err = claimDesktop(root)
		if err != nil {
			log.Fatal(err)
		}
		defer a.instance.close()
		a.prepareDeepLinks(os.Args[1:])
		if err := mygo.App.RegisterURLScheme(scheme); err != nil {
			log.Print(err)
		}
	}
	mygo.App.OnOpenURL(func(value string) {
		if err := a.openDeepLink(value); err != nil {
			log.Print(err)
		}
	})
	mygo.App.OnLocaleChanged(func(string) {
		a.refreshTray()
	})
	mygo.App.OnWindowAllClosed(a.syncDock)
	mygo.App.OnActivate(func(visible bool) {
		if !visible || a.backendState == "failed" {
			if a.settingsRequested {
				a.showSettings()
			} else {
				a.showWindow()
			}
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
		if err := a.initializeStartup(); err != nil {
			log.Print(err)
		}
		if err := mygo.Protocol.Handle("mygo", mygo.FileServer(os.DirFS(filepath.Join(a.resources, "app", "daemon", "web")))); err != nil {
			log.Print(err)
			a.quit(false)
			return
		}
		if !a.requested || !a.instance.owns() {
			mygo.App.Dock.Hide()
		}
		if a.instance.owns() {
			if err := applyAppIcon(a, appIcon(a.selectedIconColor()).PNG); err != nil {
				a.report(err)
			}
			go func() {
				if err := refreshDevelopmentBrowserHosts(a.ctx, a.resources); err != nil && a.ctx.Err() == nil {
					log.Print(err)
				}
			}()
		}
		a.startBackend()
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
