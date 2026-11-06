package server

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"fmt"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"syscall"
	"time"

	"golang.org/x/crypto/argon2"
)

func hashPassword(password string) (string, error) {
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	hash := argon2.IDKey([]byte(password), salt, 2, 65536, 1, 32)
	return fmt.Sprintf("$argon2id$v=19$m=65536,t=2,p=1$%s$%s", base64.RawStdEncoding.EncodeToString(salt), base64.RawStdEncoding.EncodeToString(hash)), nil
}
func verifyPassword(password, hash string) bool {
	parts := strings.Split(hash, "$")
	if len(parts) != 6 || parts[1] != "argon2id" || parts[2] != "v=19" {
		return false
	}
	var memory, iterations uint32
	var parallel uint8
	if _, err := fmt.Sscanf(parts[3], "m=%d,t=%d,p=%d", &memory, &iterations, &parallel); err != nil || memory < 8 || memory > 262144 || iterations < 1 || iterations > 10 || parallel < 1 || parallel > 16 {
		return false
	}
	salt, err := base64.RawStdEncoding.DecodeString(parts[4])
	if err != nil || len(salt) < 8 || len(salt) > 64 {
		return false
	}
	expected, err := base64.RawStdEncoding.DecodeString(parts[5])
	if err != nil || len(expected) < 16 || len(expected) > 64 {
		return false
	}
	actual := argon2.IDKey([]byte(password), salt, iterations, memory, parallel, uint32(len(expected)))
	return subtle.ConstantTimeCompare(actual, expected) == 1
}

var excludedInterface = regexp.MustCompile(`(?i)^(utun|tun|tap|wg|tailscale|docker|veth)`)

func (w *webServer) settings() Object {
	w.mu.RLock()
	defer w.mu.RUnlock()
	lan := w.configuredHost != "127.0.0.1" && w.configuredHost != "::1" && w.configuredHost != "localhost"
	addresses := []string{}
	if w.enabled && lan {
		interfaces, _ := net.Interfaces()
		seen := map[string]bool{}
		for _, iface := range interfaces {
			if excludedInterface.MatchString(iface.Name) {
				continue
			}
			values, _ := iface.Addrs()
			for _, value := range values {
				ip, _, err := net.ParseCIDR(value.String())
				if err == nil && ip.To4() != nil && !ip.IsLoopback() {
					address := "http://" + net.JoinHostPort(ip.String(), strconv.Itoa(w.port))
					if !seen[address] {
						addresses = append(addresses, address)
						seen[address] = true
					}
				}
			}
		}
		sort.Strings(addresses)
	}
	return Object{"port": w.port, "portManaged": w.portManaged, "enabled": w.enabled, "lanAccess": lan, "requirePassword": w.requirePassword, "hasPassword": w.passwordHash != "", "localAddress": "http://127.0.0.1:" + strconv.Itoa(w.port), "addresses": addresses, "readonly": w.app.Config.Readonly, "hostManaged": w.hostManaged}
}
func (w *webServer) checkPort(value any) (any, error) {
	if err := checkInteger(value, 1, 65535); err != nil {
		return nil, err
	}
	port := int(number(value))
	w.mu.RLock()
	current, host := w.port, w.host
	w.mu.RUnlock()
	result := Object{"port": port, "available": true}
	if port == current {
		return result, nil
	}
	listener, err := net.Listen("tcp", net.JoinHostPort(host, strconv.Itoa(port)))
	if err == nil {
		listener.Close()
		return result, nil
	}
	result["available"] = false
	reason := "unavailable"
	if errors.Is(err, syscall.EADDRINUSE) {
		reason = "inUse"
	}
	if errors.Is(err, syscall.EACCES) || errors.Is(err, syscall.EPERM) {
		reason = "permissionDenied"
	}
	result["reason"] = reason
	return result, nil
}
func (w *webServer) configure(input Object) (any, error) {
	w.configureMu.Lock()
	defer w.configureMu.Unlock()
	if err := w.app.ctx.Err(); err != nil {
		return nil, err
	}
	if w.app.Config.Readonly {
		return nil, fail("DATABASE_READ_ONLY", "Workspace is read-only")
	}
	for name := range input {
		if name != "enabled" && name != "lanAccess" && name != "requirePassword" && name != "password" && name != "port" {
			return nil, invalid("Unknown Web access setting")
		}
	}
	lan, ok := input["lanAccess"].(bool)
	if !ok {
		return nil, invalid("Expected lanAccess")
	}
	required, ok := input["requirePassword"].(bool)
	if !ok {
		return nil, invalid("Expected requirePassword")
	}
	current := w.settings()
	enabled := boolean(current["enabled"])
	if value, exists := input["enabled"]; exists {
		var ok bool
		enabled, ok = value.(bool)
		if !ok {
			return nil, invalid("Invalid enabled setting")
		}
	}
	password := ""
	if value, exists := input["password"]; exists {
		var ok bool
		password, ok = value.(string)
		if !ok || len([]rune(password)) < 8 || len([]rune(password)) > 256 {
			return nil, invalid("Passwords must contain 8–256 characters")
		}
	}
	port := int(number(current["port"]))
	if value, exists := input["port"]; exists {
		if err := checkInteger(value, 1, 65535); err != nil {
			return nil, err
		}
		port = int(number(value))
	}
	if boolean(current["portManaged"]) && port != int(number(current["port"])) {
		return nil, invalid("The port is managed by NEWSNEXT_WEB_PORT")
	}
	if boolean(current["hostManaged"]) && lan != boolean(current["lanAccess"]) {
		return nil, invalid("The listening address is managed by NEWSNEXT_WEB_HOST")
	}
	w.mu.RLock()
	hash, oldHash, configured, oldHost, oldPort, oldServer := w.passwordHash, w.passwordHash, w.configuredHost, w.host, w.port, w.server
	w.mu.RUnlock()
	if password != "" {
		var err error
		hash, err = hashPassword(password)
		if err != nil {
			return nil, err
		}
	}
	if required && hash == "" {
		return nil, invalid("Set a password before enabling password protection")
	}
	if lan != boolean(current["lanAccess"]) {
		if lan {
			configured = "0.0.0.0"
		} else {
			configured = "127.0.0.1"
		}
	}
	host := configured
	if !enabled && !boolean(current["hostManaged"]) {
		host = "127.0.0.1"
	}
	changed := host != oldHost || port != oldPort
	server := oldServer
	listener := w.listener
	if changed {
		if port == oldPort {
			w.listener.Close()
			w.retire(oldServer)
		}
		var err error
		server, listener, err = w.bind(host, port)
		if err != nil {
			if port == oldPort {
				restored, l, restoreErr := w.bind(oldHost, oldPort)
				if restoreErr != nil {
					return nil, fmt.Errorf("Bind failed: %v; restore failed: %w", err, restoreErr)
				}
				w.mu.Lock()
				w.server, w.listener = restored, l
				w.mu.Unlock()
			}
			return nil, err
		}
	}
	passwordPath := filepath.Join(w.app.Config.Root, "runtime/web/password-hash")
	persist := func() error {
		if password != "" {
			if err := writePrivateBytes(passwordPath, []byte(hash)); err != nil {
				return err
			}
		}
		previous, err := readJSON(filepath.Join(w.app.Config.Root, "web-server.json"))
		if err != nil && !os.IsNotExist(err) {
			return err
		}
		if previous == nil {
			previous = Object{}
		}
		previous["enabled"], previous["host"], previous["port"], previous["requireToken"] = enabled, configured, port, required
		return writePrivate(filepath.Join(w.app.Config.Root, "web-server.json"), previous)
	}
	if err := persist(); err != nil {
		if changed {
			server.Close()
			if port == oldPort {
				restored, l, restoreErr := w.bind(oldHost, oldPort)
				if restoreErr == nil {
					w.mu.Lock()
					w.server, w.listener = restored, l
					w.mu.Unlock()
				}
			}
		}
		if password != "" {
			if oldHash != "" {
				writePrivateBytes(passwordPath, []byte(oldHash))
			} else {
				os.Remove(passwordPath)
			}
		}
		return nil, err
	}
	w.mu.Lock()
	authChanged := enabled != w.enabled || required != w.requirePassword || password != ""
	w.server, w.listener, w.host, w.configuredHost, w.port, w.enabled, w.requirePassword, w.passwordHash = server, listener, host, configured, port, enabled, required, hash
	if authChanged {
		for token, session := range w.sessions {
			if token != w.app.Config.DesktopToken && session.Radar == nil {
				session.ExpiresAt = 0
				delete(w.sessions, token)
			}
		}
	}
	if authChanged || changed {
		close(w.authChanged)
		w.authChanged = make(chan struct{})
	}
	w.mu.Unlock()
	if changed && port != oldPort {
		w.retire(oldServer)
	}
	if port != oldPort {
		w.app.events.publish(Event{Name: "daemon.webServerChanged", Payload: Object{"port": port}})
	}
	w.app.events.publish(Event{Name: "daemon.statusChanged", Payload: Object{}})
	return w.settings(), nil
}
func writePrivateBytes(path string, body []byte) error {
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return err
	}
	file, err := os.CreateTemp(filepath.Dir(path), ".newsnext-*")
	if err != nil {
		return err
	}
	name := file.Name()
	defer os.Remove(name)
	if err = file.Chmod(0600); err == nil {
		_, err = file.Write(body)
	}
	if err == nil {
		err = file.Sync()
	}
	closeErr := file.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(name, path)
}

func (w *webServer) retire(server *http.Server) {
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		if err := server.Shutdown(ctx); err != nil {
			server.Close()
		}
	}()
}
