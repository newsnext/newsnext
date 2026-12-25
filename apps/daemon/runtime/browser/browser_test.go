package browser

import (
	"errors"
	"path/filepath"
	"runtime"
	"testing"

	"github.com/MoeForge/moego/json"
)

func TestCustomBrowsers(t *testing.T) {
	root := t.TempDir()
	b := Browser{Name: "Example", App: filepath.Join(root, "Example.app"), Family: Chromium, Location: filepath.Join(root, "data")}
	if runtime.GOOS == "windows" {
		b.Location = `Vendor\Example`
	}
	if err := Save(root, []Browser{b}); err != nil {
		t.Fatal(err)
	}
	b.ID = b.Name
	if list, err := Load(root); err != nil || len(list) != 1 || list[0] != b {
		t.Fatal(list, err)
	}
	if list, err := Load(t.TempDir()); err != nil || len(list) != 0 {
		t.Fatal("leaked into another runtime", list, err)
	}
	for _, name := range []string{"chrome", "Google Chrome", "EXAMPLE", "--registered", "../folder", "..", ""} {
		other := b
		other.Name = name
		other.App += "2"
		if err := Save(root, []Browser{b, other}); err == nil {
			t.Fatalf("accepted conflicting or unsafe name %q", name)
		}
	}
	for _, field := range []string{"family", "path", "location", "duplicate", "conflict"} {
		other := b
		other.Name = "Another"
		other.App += "2"
		switch field {
		case "family":
			other.Family = "other"
		case "path":
			other.App = "app"
		case "location":
			other.Location = "../data"
		case "duplicate":
			other.App = b.App
		case "conflict":
			other.Family = Firefox
			if runtime.GOOS == "linux" {
				continue
			}
		}
		if err := Save(root, []Browser{b, other}); err == nil {
			t.Fatalf("accepted invalid %s", field)
		}
	}
	if list, err := Load(root); err != nil || len(list) != 1 || list[0] != b {
		t.Fatal("damaged valid catalog", list, err)
	}
	b.Location = filepath.Join(root, "NativeMessagingHosts")
	if b.HostDirectory("darwin") != b.Location {
		t.Fatal("nested NativeMessagingHosts")
	}
	if err := Save("", []Browser{b}); !errors.Is(err, ErrInvalid) {
		t.Fatal("missing runtime accepted")
	}
}

func TestCustomBrowserCannotReplacePreset(t *testing.T) {
	root := t.TempDir()
	b := Browser{Name: "Zen", App: filepath.Join(root, "Zen"), Family: Firefox, Location: filepath.Join(root, "data")}
	if runtime.GOOS == "windows" {
		b.Location = "Mozilla"
	}
	if err := Save(root, []Browser{b}); !errors.Is(err, ErrDuplicate) {
		t.Fatalf("saved a duplicate preset: %v", err)
	}
	data, err := json.Marshal([]Browser{b})
	if err != nil {
		t.Fatal(err)
	}
	if err := WriteFile(customPath(root), data); err != nil {
		t.Fatal(err)
	}
	if _, err := Load(root); !errors.Is(err, ErrDuplicate) {
		t.Fatalf("loaded a duplicate preset: %v", err)
	}
}

func TestPresetNamesAndHostLocations(t *testing.T) {
	for _, p := range presets {
		for _, name := range append([]string{p.id, p.name}, p.aliases...) {
			if b := Identify(name); b.ID != p.id || b.Family != p.family {
				t.Errorf("%q identified as %+v, want %s", name, b, p.id)
			}
		}
	}
	for _, name := range []string{"Brave Beta", "Firefox Developer Edition", "Opera Developer", "Other"} {
		if b := Identify(name); b.ID != "" {
			t.Errorf("unexpected match for %q: %s", name, b.ID)
		}
	}
	home := t.TempDir()
	for platform, want := range map[string]int{"darwin": 18, "linux": 11, "windows": 10} {
		if got := len(Presets(platform, home)); got != want {
			t.Errorf("%s lists %d presets, want %d", platform, got, want)
		}
	}
	for _, tc := range []struct{ platform, id, family, location string }{
		{"darwin", "zen", Firefox, "Mozilla"},
		{"darwin", "librewolf", Firefox, "LibreWolf"},
		{"darwin", "brave", Chromium, "Google/Chrome"},
		{"darwin", "opera", Chromium, "Google/Chrome"},
		{"darwin", "comet", Chromium, "Google/Chrome"},
		{"darwin", "vivaldi", Chromium, "Vivaldi"},
		{"darwin", "floorp", Firefox, "Mozilla"},
		{"darwin", "helium", Chromium, "net.imput.helium"},
		{"darwin", "opera-gx", Chromium, "com.operasoftware.OperaGX"},
		{"darwin", "atlas", Chromium, "com.openai.atlas/browser-data/host"},
		{"linux", "zen", Firefox, ".mozilla"},
		{"linux", "librewolf", Firefox, ".librewolf"},
		{"linux", "brave", Chromium, ".config/BraveSoftware/Brave-Browser"},
		{"linux", "opera", Chromium, ".config/opera"},
		{"linux", "opera-gx", Chromium, ".config/opera-gx"},
		{"linux", "vivaldi", Chromium, ".config/vivaldi"},
		{"linux", "helium", Chromium, ".config/net.imput.helium"},
		{"windows", "zen", Firefox, "Mozilla"},
		{"windows", "librewolf", Firefox, "Mozilla"},
		{"windows", "brave", Chromium, `Google\Chrome`},
		{"windows", "opera", Chromium, `Google\Chrome`},
		{"windows", "opera-gx", Chromium, `Google\Chrome`},
		{"windows", "vivaldi", Chromium, `Google\Chrome`},
	} {
		var got Browser
		for _, b := range Presets(tc.platform, home) {
			if b.ID == tc.id {
				got = b
			}
		}
		want := tc.location
		switch tc.platform {
		case "darwin":
			want = filepath.Join(home, "Library/Application Support", want)
		case "linux":
			want = filepath.Join(home, want)
		}
		if got.Family != tc.family || got.Location != want {
			t.Errorf("%s %s: got %+v, want %s at %s", tc.platform, tc.id, got, tc.family, want)
		}
	}
}
