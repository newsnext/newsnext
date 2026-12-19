package runtime

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
)

func DefaultDatabase(root string) string {
	return filepath.Join(root, "data", "newsnext.history.db")
}

func IPCName(prefix, home, standardRoot, root, database string) (string, error) {
	user := strconv.Itoa(os.Getuid())
	if runtime.GOOS == "windows" {
		hash := sha256.Sum256([]byte(home))
		user = hex.EncodeToString(hash[:])[:12]
	}
	name := prefix + "." + user
	actual, err := ipcPaths(root, database)
	if err != nil {
		return "", err
	}
	standard, err := ipcPaths(standardRoot, DefaultDatabase(standardRoot))
	if err != nil {
		return "", err
	}
	if actual != standard {
		name += "." + IPCIdentitySuffix(actual[:])
	}
	return name, nil
}

// The order is part of the IPC identity shared with the JavaScript launcher.
func ipcPaths(root, database string) ([2]string, error) {
	paths := [2]string{database, root}
	for i, path := range paths {
		resolved, err := CanonicalPath(path)
		if err != nil {
			return paths, err
		}
		paths[i] = resolved
	}
	return paths, nil
}

func IPCEndpoint(name string) string {
	if runtime.GOOS == "windows" {
		return `\\.\pipe\` + name
	}
	return "/tmp/" + name
}

func CanonicalPath(path string) (string, error) {
	path, err := filepath.Abs(path)
	if err != nil {
		return "", err
	}
	resolved, err := filepath.EvalSymlinks(path)
	if err == nil {
		return resolved, nil
	}
	if !os.IsNotExist(err) || filepath.Dir(path) == path {
		return "", err
	}
	parent, err := CanonicalPath(filepath.Dir(path))
	if err != nil {
		return "", err
	}
	return filepath.Join(parent, filepath.Base(path)), nil
}

// Match JSON.stringify exactly, including paths containing &, Unicode or U+2028.
func IPCIdentitySuffix(paths []string) string {
	var b strings.Builder
	b.WriteByte('[')
	for i, path := range paths {
		if i > 0 {
			b.WriteByte(',')
		}
		b.WriteByte('"')
		for _, r := range path {
			switch r {
			case '"', '\\':
				b.WriteByte('\\')
				b.WriteRune(r)
			case '\b':
				b.WriteString(`\b`)
			case '\f':
				b.WriteString(`\f`)
			case '\n':
				b.WriteString(`\n`)
			case '\r':
				b.WriteString(`\r`)
			case '\t':
				b.WriteString(`\t`)
			default:
				if r < 32 {
					fmt.Fprintf(&b, `\u%04x`, r)
				} else {
					b.WriteRune(r)
				}
			}
		}
		b.WriteByte('"')
	}
	b.WriteByte(']')
	hash := sha256.Sum256([]byte(b.String()))
	return hex.EncodeToString(hash[:])[:12]
}
