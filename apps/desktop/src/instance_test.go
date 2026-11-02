package main

import (
	"context"
	"errors"
	"os"
	"testing"
	"time"

	"newsnext/desktop/src/internal/protocol"
)

func TestDesktopOwnershipIsScopedAndForwardsToExistingOwner(t *testing.T) {
	root := t.TempDir()
	owner, err := claimDesktop(root)
	if err != nil {
		t.Fatal(err)
	}
	defer owner.close()
	secondary, err := claimDesktop(root)
	if err != nil {
		t.Fatal(err)
	}
	defer secondary.close()
	other, err := claimDesktop(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer other.close()
	if !owner.owns() || secondary.owns() || !other.owns() {
		t.Fatal("native ownership crossed configuration roots")
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	endpoint := testDesktopEndpoint()
	opened := make(chan string, 1)
	if owned, err := owner.attach(ctx, endpoint, false, func(_ context.Context, method string) (*protocol.Status, error) {
		opened <- method
		return &protocol.Status{PID: os.Getpid(), BackendState: "failed"}, nil
	}); err != nil || !owned {
		t.Fatal("primary did not serve its native endpoint", err)
	}
	if owned, err := secondary.attach(ctx, endpoint, false, nil); err != nil || owned {
		t.Fatal("secondary did not reuse the native owner", err)
	}
	if method := <-opened; method != "open" {
		t.Fatal("manual launch did not request the existing window", method)
	}
}

func TestSecondaryLaunchCancelsWithoutTakingOwnership(t *testing.T) {
	root := t.TempDir()
	owner, err := claimDesktop(root)
	if err != nil {
		t.Fatal(err)
	}
	defer owner.close()
	secondary, err := claimDesktop(root)
	if err != nil {
		t.Fatal(err)
	}
	defer secondary.close()
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Millisecond)
	defer cancel()
	if _, err := secondary.attach(ctx, testDesktopEndpoint(), true, nil); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatal("secondary ignored cancellation", err)
	}
	if secondary.owns() {
		t.Fatal("secondary took a still-owned native shell")
	}
}

func TestSecondaryTakesOverAfterRetiringNativeOwner(t *testing.T) {
	root := t.TempDir()
	owner, err := claimDesktop(root)
	if err != nil {
		t.Fatal(err)
	}
	defer owner.close()
	secondary, err := claimDesktop(root)
	if err != nil {
		t.Fatal(err)
	}
	defer secondary.close()
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	release := time.AfterFunc(30*time.Millisecond, owner.close)
	defer release.Stop()
	owned, err := secondary.attach(ctx, testDesktopEndpoint(), false, func(context.Context, string) (*protocol.Status, error) { return &protocol.Status{}, nil })
	if err != nil || !owned || !secondary.owns() {
		t.Fatal("secondary did not take over its retired native owner", err)
	}
}
