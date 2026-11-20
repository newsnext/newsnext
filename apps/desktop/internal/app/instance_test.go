package app

import (
	"context"
	"errors"
	"os"
	"testing"
	"time"

	"github.com/MoeForge/moego/json"
	"newsnext/desktop/internal/control"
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
	destination := make(chan json.RawMessage, 1)
	if owned, err := owner.attach(ctx, endpoint, false, nil, func(_ context.Context, method string, params json.RawMessage) (*control.Status, error) {
		opened <- method
		destination <- params
		return &control.Status{PID: os.Getpid(), BackendState: "failed"}, nil
	}); err != nil || !owned {
		t.Fatal("primary did not serve its native endpoint", err)
	}
	params := json.RawMessage(`{"route":"/board/main?layer=next"}`)
	if owned, err := secondary.attach(ctx, endpoint, false, params, nil); err != nil || owned {
		t.Fatal("secondary did not reuse the native owner", err)
	}
	if method := <-opened; method != "open" {
		t.Fatal("manual launch did not request the existing window", method)
	}
	if string(<-destination) != string(params) {
		t.Fatal("secondary launch lost its route")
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
	if _, err := secondary.attach(ctx, testDesktopEndpoint(), true, nil, nil); !errors.Is(err, context.DeadlineExceeded) {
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
	owned, err := secondary.attach(ctx, testDesktopEndpoint(), false, nil, func(context.Context, string, json.RawMessage) (*control.Status, error) {
		return &control.Status{}, nil
	})
	if err != nil || !owned || !secondary.owns() {
		t.Fatal("secondary did not take over its retired native owner", err)
	}
}

func TestDesktopOpenRetainsRouteAndRejectsExternalNavigation(t *testing.T) {
	a := settingsTest(t)
	instance, err := claimDesktop(a.connection.Root)
	if err != nil {
		t.Fatal(err)
	}
	defer instance.close()
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	endpoint := testDesktopEndpoint()
	if _, err := instance.attach(ctx, endpoint, false, nil, a.nativeRequest); err != nil {
		t.Fatal(err)
	}
	request := func(params string) error {
		t.Helper()
		_, err := desktopCall(ctx, endpoint+".desktop", "open", json.RawMessage(params))
		return err
	}
	if err := request(`{}`); err != nil {
		t.Fatal("home request did not show the main window", err)
	}
	appMain(func() {
		if !a.requested || a.settingsRequested {
			t.Fatal("home request did not show the main window")
		}
	})
	if err := request(`{"route":"/board/main?layer=next"}`); err != nil {
		t.Fatal("open request lost its route before window readiness", err)
	}
	appMain(func() {
		if a.navigation.Href != "/board/main?layer=next" {
			t.Fatal("open request lost its route before window readiness")
		}
	})
	for _, params := range []string{`{"route":"https://example.com"}`, `{"route":"//example.com"}`, `{"route":"javascript:alert(1)"}`, `{"route":1}`, `{"command":"stop"}`, `[]`} {
		if err := request(params); err == nil {
			t.Fatal("invalid desktop open parameters accepted", params)
		}
		appMain(func() {
			if a.navigation.Href != "/board/main?layer=next" {
				t.Fatal("invalid request changed the pending route")
			}
		})
	}
}
