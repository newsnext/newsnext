package server

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/MoeForge/moego/json"
)

type testBrowser struct {
	peer       *Peer
	url, token string
	ctx        context.Context
	cancel     context.CancelFunc
	mu         sync.Mutex
	active     map[string]context.CancelFunc
	messages   chan Object
}

func (b *testBrowser) send(path string, value any) (*http.Response, error) {
	return b.upload(path, "application/json", bytes.NewReader(raw(value)), nil)
}
func (b *testBrowser) upload(path, content string, body io.Reader, headers http.Header) (*http.Response, error) {
	request, _ := http.NewRequestWithContext(b.ctx, "POST", b.url+path, body)
	request.Header = headers.Clone()
	if request.Header == nil {
		request.Header = http.Header{}
	}
	request.Header.Set("Content-Type", content)
	request.Header.Set("Authorization", "Bearer "+b.token)
	return http.DefaultClient.Do(request)
}
func connectTestBrowser(t *testing.T, app *Server, connectionID string, handler func(context.Context, string, Object) (any, error)) *testBrowser {
	t.Helper()
	host, remote := net.Pipe()
	serverPeer, peer := newPeer(host), newPeer(remote)
	ctx, cancel := context.WithCancel(context.Background())
	b := &testBrowser{peer: peer, ctx: ctx, cancel: cancel, active: map[string]context.CancelFunc{}, messages: make(chan Object, 16)}
	t.Cleanup(func() { cancel(); peer.Close(); serverPeer.Close() })
	peer.closedHook = cancel
	ready := make(chan Object, 1)
	serverPeer.register = func(peer *Peer, input Object) error {
		return app.browsers.registerInstallation(peer, input, connectionID)
	}
	peer.register = func(_ *Peer, input Object) error { ready <- input; return nil }
	go serverPeer.read()
	go peer.read()
	if err := peer.Send(Object{"type": "register", "protocolVersion": contracts.ProtocolVersion, "browser": Object{"installationId": "installation-" + connectionID, "browser": "Test", "extensionVersion": "1"}}); err != nil {
		t.Fatal(err)
	}
	select {
	case bootstrap := <-ready:
		b.url = text(bootstrap["url"])
		response, err := b.send("/api/browser/session", Object{"ticket": bootstrap["ticket"]})
		if err != nil {
			t.Fatal(err)
		}
		var value Object
		json.NewDecoder(response.Body).Decode(&value)
		response.Body.Close()
		b.token = text(value["token"])
		if b.token == "" {
			t.Fatalf("Authentication failed: %s", raw(value))
		}
	case <-time.After(2 * time.Second):
		t.Fatal("Browser bootstrap timed out")
	}
	request, _ := http.NewRequestWithContext(ctx, "GET", b.url+"/api/browser/events", nil)
	request.Header.Set("Authorization", "Bearer "+b.token)
	stream, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	if stream.StatusCode != 200 {
		stream.Body.Close()
		t.Fatal("SSE not connected", stream.StatusCode)
	}
	scanner := bufio.NewScanner(stream.Body)
	scanner.Buffer(make([]byte, 4096), 2<<20)
	if !scanner.Scan() || !strings.Contains(scanner.Text(), `"ready"`) {
		t.Fatal("No browser HTTP ready event")
	}
	var initial Object
	if err := json.Unmarshal([]byte(strings.TrimPrefix(scanner.Text(), "data: ")), &initial); err != nil {
		t.Fatal(err)
	}
	b.messages <- initial
	go func() {
		defer stream.Body.Close()
		defer cancel()
		defer peer.Close()
		for scanner.Scan() {
			line := scanner.Text()
			if !strings.HasPrefix(line, "data: ") {
				continue
			}
			var message Object
			if json.Unmarshal([]byte(strings.TrimPrefix(line, "data: ")), &message) != nil {
				return
			}
			if message["type"] == "icon" {
				select {
				case b.messages <- message:
				default:
				}
				continue
			}
			id := text(message["id"])
			if id == "" {
				continue
			}
			if message["type"] == "cancel" {
				b.mu.Lock()
				stop := b.active[id]
				b.mu.Unlock()
				if stop != nil {
					stop()
				}
				continue
			}
			if message["type"] != "execute" {
				continue
			}
			operation, stop := context.WithCancel(ctx)
			b.mu.Lock()
			b.active[id] = stop
			b.mu.Unlock()
			go func() {
				defer stop()
				defer func() { b.mu.Lock(); delete(b.active, id); b.mu.Unlock() }()
				command := object(message["request"])
				value, err := handler(operation, text(command["name"]), object(command["input"]))
				if err != nil {
					code := "BROWSER_REQUEST_FAILED"
					var failure *Error
					if errors.As(err, &failure) {
						code = failure.Code
					}
					response, _ := b.send("/api/browser/rpc", Object{"id": id, "error": Object{"code": code, "message": err.Error()}})
					if response != nil {
						response.Body.Close()
					}
					return
				}
				upstream, streaming := value.(*http.Response)
				if !streaming {
					response, _ := b.send("/api/browser/rpc", Object{"id": id, "result": value})
					if response != nil {
						response.Body.Close()
					}
					return
				}
				defer upstream.Body.Close()
				headers := [][2]string{}
				for key, values := range upstream.Header {
					for _, value := range values {
						headers = append(headers, [2]string{key, value})
					}
				}
				response, err := b.send("/api/browser/rpc", Object{"id": id, "result": Object{"status": upstream.StatusCode, "statusText": http.StatusText(upstream.StatusCode), "headers": headers, "url": upstream.Request.URL.String()}})
				if err != nil {
					return
				}
				response.Body.Close()
				body := make([]byte, browserChunkLimit)
				sequence := 0
				for {
					n, readErr := upstream.Body.Read(body)
					headers := http.Header{"X-Newsnext-Sequence": []string{strconv.Itoa(sequence)}}
					if readErr == io.EOF {
						headers.Set("X-NewsNext-Final", "1")
					}
					if n > 0 || readErr == io.EOF {
						response, err := b.upload(fmt.Sprintf("/api/browser/requests/%s/body", id), "application/octet-stream", bytes.NewReader(body[:n]), headers)
						if err != nil {
							return
						}
						response.Body.Close()
						if response.StatusCode != 204 {
							return
						}
						sequence++
					}
					if readErr != nil {
						return
					}
				}
			}()
		}
	}()
	return b
}
