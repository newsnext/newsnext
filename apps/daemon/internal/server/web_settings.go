package server

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"sort"
	"strconv"
	"syscall"
	"time"

	"github.com/MoeForge/moego/regexp"
)

var excludedInterface = regexp.MustCompile(`(?i)^(utun|tun|tap|wg|tailscale|docker|veth)`)

const webServerChanged = "daemon.webServerChanged"

func webServerPortEvent(port int) Event {
	return Event{Name: webServerChanged, Payload: Object{"port": port}}
}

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
	return Object{"port": w.port, "portManaged": w.portManaged, "enabled": w.enabled, "lanAccess": lan, "localAddress": "http://127.0.0.1:" + strconv.Itoa(w.port), "addresses": addresses, "readonly": w.app.Config.Readonly, "hostManaged": w.hostManaged}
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
		if name != "enabled" && name != "lanAccess" && name != "port" {
			return nil, invalid("Unknown Web access setting")
		}
	}
	lan, ok := input["lanAccess"].(bool)
	if !ok {
		return nil, invalid("Expected lanAccess")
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
	configured, oldHost, oldPort, oldServer := w.configuredHost, w.host, w.port, w.server
	w.mu.RUnlock()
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
	_, err := w.app.workspace.updateConfig(func(config *persistedConfig, _ ApplicationData) error {
		config.Web = webConfig{Enabled: enabled, Host: configured, Port: port}
		return nil
	})
	if err != nil {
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
		return nil, err
	}
	w.mu.Lock()
	if enabled != w.enabled || changed {
		close(w.accessChanged)
		w.accessChanged = make(chan struct{})
	}
	w.server, w.listener, w.host, w.configuredHost, w.port, w.enabled = server, listener, host, configured, port, enabled
	w.mu.Unlock()
	if changed && port != oldPort {
		w.retire(oldServer)
	}
	if port != oldPort {
		w.app.events.publish(webServerPortEvent(port))
	}
	w.app.events.publish(Event{Name: "daemon.statusChanged", Payload: Object{}})
	return w.settings(), nil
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
