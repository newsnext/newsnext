package server

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestDaemonLockScopesCancellationAndRelease(t *testing.T) {
	root := t.TempDir()
	release, err := acquireDaemonLock(context.Background(), root)
	if err != nil {
		t.Fatal(err)
	}
	defer release()
	canceled, stop := context.WithCancel(context.Background())
	stop()
	if acquired, err := acquireDaemonLock(canceled, root); err != context.Canceled || acquired != nil {
		t.Fatal("canceled startup acquired ownership", err)
	}
	other, err := acquireDaemonLock(context.Background(), t.TempDir())
	if err != nil {
		t.Fatal("independent root was blocked", err)
	}
	other()
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Millisecond)
	defer cancel()
	if acquired, err := acquireDaemonLock(ctx, root); !lockedError(err) {
		if acquired != nil {
			acquired()
		}
		t.Fatal("competing daemon ignored cancellation", err)
	}
	release()
	reacquired, err := acquireDaemonLock(context.Background(), root)
	if err != nil {
		t.Fatal("retired daemon retained ownership", err)
	}
	reacquired()
	files, err := os.ReadDir(filepath.Join(root, "runtime"))
	if err != nil || len(files) != 1 || files[0].Name() != "daemon.lock" {
		t.Fatal("daemon ownership created auxiliary lock files", err)
	}
}

func TestServerOwnsRootAcrossDatabaseOverrides(t *testing.T) {
	app := browserTestApp(t)
	otherDatabase := filepath.Join(app.Config.Root, "other.history.db")
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Millisecond)
	defer cancel()
	if other, err := StartContext(ctx, Options{Root: app.Config.Root, Database: otherDatabase, Resources: app.Config.Resources, Create: true}); !lockedError(err) {
		if other != nil {
			other.Close(context.Background())
		}
		t.Fatal("a database override bypassed configuration ownership", err)
	}
	if _, err := os.Stat(otherDatabase); !os.IsNotExist(err) {
		t.Fatal("waiting daemon opened storage before gaining ownership")
	}
}

func TestDaemonOwnershipLastsUntilRequestsDrain(t *testing.T) {
	app := browserTestApp(t)
	app.requests.Add(1)
	done := make(chan error, 1)
	go func() { done <- app.Close(context.Background()) }()
	<-app.ctx.Done()
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Millisecond)
	defer cancel()
	acquired, err := acquireDaemonLock(ctx, app.Config.Root)
	app.requests.Done()
	if acquired != nil {
		acquired()
	}
	if !lockedError(err) {
		t.Fatal("shutdown released ownership before requests drained", err)
	}
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	release, err := acquireDaemonLock(context.Background(), app.Config.Root)
	if err != nil {
		t.Fatal(err)
	}
	release()
}

func TestFailedServerStartupReleasesOwnership(t *testing.T) {
	root := t.TempDir()
	if app, err := Start(Options{Root: root}); err == nil {
		app.Close(context.Background())
		t.Fatal("missing database was initialized without authorization")
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	release, err := acquireDaemonLock(ctx, root)
	if err != nil {
		t.Fatal("failed startup retained ownership", err)
	}
	release()
}

func lockedError(err error) bool { failure, ok := err.(*Error); return ok && failure.Code == "ELOCKED" }
