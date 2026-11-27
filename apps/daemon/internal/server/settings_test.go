package server

import (
	"bufio"
	"context"
	"net"
	"net/http"
	"os"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/MoeForge/moego/json"
)

func TestIncompleteAppearanceSettingsAreRejectedWithoutChangingData(t *testing.T) {
	for _, key := range []string{"appIconColor", "layoutDensity"} {
		t.Run(key, func(t *testing.T) {
			s := transferServer(t)
			root := s.workspace.root
			state := clone(s.workspace.state)
			delete(object(state.Settings["appearance"]), key)
			if err := writePrivate(s.workspace.configPath(), state.configFile()); err != nil {
				t.Fatal(err)
			}
			saved, _ := os.ReadFile(s.workspace.configPath())
			if _, err := openWorkspace(root, false, nil); err == nil {
				t.Fatal("incomplete settings were accepted at startup")
			}
			after, _ := os.ReadFile(s.workspace.configPath())
			if string(saved) != string(after) {
				t.Fatal("rejected workspace was rewritten")
			}
			before := s.workspace.Read()
			input := transferInput("settings")
			input["file"] = Object{"kind": portableDataKind, "version": portableDataVersion, "data": Object{"settings": state.Settings}}
			if _, err := s.importData(t.Context(), input); err == nil {
				t.Fatal("incomplete settings were accepted on import")
			}
			if !reflect.DeepEqual(before, s.workspace.Read()) {
				t.Fatal("rejected import changed settings")
			}
		})
	}
}

func TestSharedAppIconPersistsAndRejectsInvalidChanges(t *testing.T) {
	s := transferServer(t)
	var event Event
	s.workspace.changed = func(next Event) { event = next }
	if _, err := s.patchSettings(Object{"appearance": Object{"appIconColor": "purple"}}); err != nil {
		t.Fatal(err)
	}
	published, ok := event.Payload.(settingsState)
	if event.Name != "settings.changed" || !ok || text(object(published.Settings["appearance"])["appIconColor"]) != "purple" {
		t.Fatal("shared state did not publish the App icon change")
	}
	reopened, err := openWorkspace(s.workspace.root, false, nil)
	if err != nil || !reflect.DeepEqual(reopened.Read(), s.workspace.Read()) {
		t.Fatal("shared App icon did not survive reopening", err)
	}
	defer reopened.Close()
	before := s.workspace.Read()
	disk, _ := os.ReadFile(s.workspace.path)
	for _, color := range []any{nil, "invalid", "../../icon", "#ad46ff", 3, Object{}} {
		if _, err := s.patchSettings(Object{"appearance": Object{"appIconColor": color}}); err == nil {
			t.Fatalf("invalid App icon accepted: %v", color)
		}
	}
	after, _ := os.ReadFile(s.workspace.path)
	if string(disk) != string(after) || !reflect.DeepEqual(before, s.workspace.Read()) {
		t.Fatal("invalid icon change modified shared state")
	}
	s.workspace.readonly = true
	if _, err := s.patchSettings(Object{"appearance": Object{"appIconColor": "blue"}}); err == nil {
		t.Fatal("read-only App icon change succeeded")
	}
}

func TestApplicationStreamSendsSettingsAndWebPortChanges(t *testing.T) {
	t.Setenv("NEWSNEXT_WEB_HOST", "127.0.0.1")
	s := browserTestApp(t)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, s.URL()+"/api/events", nil)
	if err != nil {
		t.Fatal(err)
	}
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	stream := bufio.NewScanner(response.Body)
	if response.StatusCode != http.StatusOK || !stream.Scan() || stream.Text() != ": connected" {
		t.Fatal("event stream did not connect", response.Status)
	}
	readEvent := func(names ...string) Event {
		t.Helper()
		for stream.Scan() {
			message, ok := strings.CutPrefix(stream.Text(), "data: ")
			if !ok {
				continue
			}
			var event Event
			if err := json.Unmarshal([]byte(message), &event); err != nil {
				t.Fatal(err)
			}
			if slices.Contains(names, event.Name) {
				return event
			}
		}
		t.Fatal("expected event missing", names, stream.Err())
		return Event{}
	}
	if initial := readEvent("state"); canonical(initial.Payload) != canonical(s.workspace.Read()) {
		t.Fatal("event stream did not send the current Workspace before subsequent changes")
	}
	result, err := s.Call(ctx, "app.patchSettings", Object{"patch": Object{"appearance": Object{"appIconColor": "purple"}}})
	if err != nil {
		t.Fatal(err)
	}
	event := readEvent("state", "settings.changed")
	if event.Name != "settings.changed" || canonical(event.Payload) != canonical(result) {
		t.Fatal("event stream did not send the committed settings alone", event.Name)
	}
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := listener.Addr().(*net.TCPAddr).Port
	listener.Close()
	if _, err := s.Call(ctx, "app.updateWebAccess", Object{"port": port, "lanAccess": false}); err != nil {
		t.Fatal(err)
	}
	if portEvent := readEvent(webServerChanged); number(object(portEvent.Payload)["port"]) != float64(port) {
		t.Fatal("retired event stream did not report the new port", portEvent.Payload)
	}
}

func TestLayoutDensitySettings(t *testing.T) {
	s := transferServer(t)
	for _, density := range []string{"comfortable", "standard", "compact"} {
		if _, err := s.patchSettings(Object{"appearance": Object{"layoutDensity": density}}); err != nil {
			t.Fatal(err)
		}
		reopened, err := openWorkspace(s.workspace.root, false, nil)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { reopened.Close() })
		if got := object(reopened.Read().Settings["appearance"])["layoutDensity"]; got != density {
			t.Fatalf("layout density did not survive reopening: %v", got)
		}
	}
	before := canonical(s.workspace.Read())
	for _, invalidValue := range []any{"", "wide", nil, 1} {
		if _, err := s.patchSettings(Object{"appearance": Object{"layoutDensity": invalidValue}}); err == nil {
			t.Fatalf("accepted invalid layout density: %v", invalidValue)
		}
		if canonical(s.workspace.Read()) != before {
			t.Fatal("invalid density changed saved state")
		}
	}
}

func TestTimelineScrollAnchoringSettings(t *testing.T) {
	const key = "timelineScrollAnchoring"
	s := transferServer(t)
	legacy := clone(s.workspace.state)
	if got := object(legacy.Settings["appearance"])[key]; got != true {
		t.Fatalf("expected anchoring by default, got %v", got)
	}
	delete(object(legacy.Settings["appearance"]), key)
	if err := writePrivate(s.workspace.configPath(), legacy.configFile()); err != nil {
		t.Fatal(err)
	}
	reopened, err := openWorkspace(s.workspace.root, false, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	if got := object(reopened.Read().Settings["appearance"])[key]; got != true {
		t.Fatalf("expected anchoring for existing workspaces, got %v", got)
	}

	if _, err := s.patchSettings(Object{"appearance": Object{key: false}}); err != nil {
		t.Fatal(err)
	}
	saved, err := openWorkspace(s.workspace.root, false, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer saved.Close()
	if got := object(saved.Read().Settings["appearance"])[key]; got != false {
		t.Fatalf("expected disabled anchoring to survive reopening, got %v", got)
	}
	for _, value := range []any{nil, "false", 0} {
		if _, err := s.patchSettings(Object{"appearance": Object{key: value}}); err == nil {
			t.Fatalf("accepted invalid anchoring value: %v", value)
		}
	}
}

func TestAppearancePatchPreservesValidationAndNormalization(t *testing.T) {
	s := transferServer(t)
	font := strings.Repeat("字", 198)
	if _, err := s.patchSettings(Object{"appearance": Object{"fontFamily": " " + font + " ", "fontSize": 24}}); err != nil {
		t.Fatal(err)
	}
	before := s.workspace.Read()
	appearance := object(before.Settings["appearance"])
	if appearance["fontFamily"] != font || appearance["fontSize"] != float64(24) {
		t.Fatal("valid appearance changes were not normalized")
	}
	for _, patch := range []Object{
		{"fontFamily": strings.Repeat("字", 201)},
		{"fontFamily": "Arial\u0085"},
		{"fontSize": 16.5},
		{"fontSize": "16"},
		{"unknown": true},
	} {
		patch["themeMode"] = "dark"
		if _, err := s.patchSettings(Object{"appearance": patch}); err == nil {
			t.Fatalf("accepted invalid appearance patch: %v", patch)
		}
		if !reflect.DeepEqual(before, s.workspace.Read()) {
			t.Fatal("invalid appearance patch changed the workspace")
		}
	}
}
