package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sync"
	"time"

	"newsnext/desktop/src/internal/protocol"
)

const maxControlBytes = 1024 * 1024

// backend owns exactly one Go server child. It never signals a PID discovered on disk.
type backend struct {
	cmd        *exec.Cmd
	stdin      io.WriteCloser
	writeMu    sync.Mutex
	mu         sync.Mutex
	pending    map[int]chan protocol.Message
	nextID     int
	done       chan struct{}
	ready      chan protocol.Message
	onMessage  func(protocol.Message)
	background bool
	exitError  error
}

func newBackend(onMessage func(protocol.Message)) *backend {
	return &backend{pending: make(map[int]chan protocol.Message), done: make(chan struct{}), ready: make(chan protocol.Message, 1), onMessage: onMessage}
}

func (b *backend) start(ctx context.Context, resources string) (protocol.Connection, error) {
	started := time.Now()
	if err := ctx.Err(); err != nil {
		close(b.done)
		return protocol.Connection{}, err
	}
	binary := "newsnext-server"
	if runtime.GOOS == "windows" {
		binary += ".exe"
	}
	b.cmd = exec.Command(filepath.Join(resources, "bin", binary), "--desktop", "--resources", resources)
	configureBackendProcess(b.cmd)
	b.cmd.Dir = resources
	background := "0"
	if b.background {
		background = "1"
	}
	b.cmd.Env = append(os.Environ(), "NEWSNEXT_DESKTOP_BACKGROUND="+background)
	b.cmd.Stderr = os.Stderr
	var err error
	b.stdin, err = b.cmd.StdinPipe()
	if err != nil {
		close(b.done)
		return protocol.Connection{}, err
	}
	stdout, err := b.cmd.StdoutPipe()
	if err != nil {
		b.stdin.Close()
		close(b.done)
		return protocol.Connection{}, err
	}
	if err = b.cmd.Start(); err != nil {
		b.stdin.Close()
		close(b.done)
		return protocol.Connection{}, err
	}
	go func() {
		b.read(stdout)
		if err := b.cmd.Wait(); err != nil {
			b.exitError = err
			fmt.Fprintln(os.Stderr, "Server backend:", err)
		}
		close(b.done)
	}()
	timer := time.NewTimer(30 * time.Second)
	defer timer.Stop()
	select {
	case message := <-b.ready:
		if message.Error != "" {
			return protocol.Connection{}, errors.New(message.Error)
		}
		if message.Kind == "forwarded" {
			return protocol.Connection{}, errForwarded
		}
		if message.Connection == nil {
			return protocol.Connection{}, errors.New("Server did not supply a desktop connection")
		}
		log.Printf("Backend ready in %s", time.Since(started))
		return *message.Connection, nil
	case <-b.done:
		return protocol.Connection{}, errors.New("Server exited before becoming ready")
	case <-ctx.Done():
		return protocol.Connection{}, ctx.Err()
	case <-timer.C:
		return protocol.Connection{}, errors.New("Server startup timed out")
	}
}

var errForwarded = errors.New("opened existing desktop instance")

func (b *backend) read(stdout io.Reader) {
	scanner := bufio.NewScanner(stdout)
	scanner.Buffer(make([]byte, 4096), maxControlBytes)
	for scanner.Scan() {
		var message protocol.Message
		if err := json.Unmarshal(scanner.Bytes(), &message); err != nil {
			fmt.Fprintln(os.Stderr, "Invalid Server control frame:", err)
			break
		}
		switch message.Kind {
		case "ready", "forwarded":
			select {
			case b.ready <- message:
			default:
			}
		case "response":
			b.mu.Lock()
			result := b.pending[message.ID]
			delete(b.pending, message.ID)
			b.mu.Unlock()
			if result != nil {
				result <- message
			}
		default:
			// Keep reading while a UI command is marshalled to the main thread.
			go b.onMessage(message)
		}
	}
	if err := scanner.Err(); err != nil {
		fmt.Fprintln(os.Stderr, "Server control channel:", err)
	}
	// A malformed/oversized frame or closed output also closes the owning pipe.
	b.stdin.Close()
}

func (b *backend) send(message protocol.Message) error {
	data, err := json.Marshal(message)
	if err != nil {
		return err
	}
	if len(data) >= maxControlBytes {
		return errors.New("desktop control frame exceeds size limit")
	}
	b.writeMu.Lock()
	defer b.writeMu.Unlock()
	if b.stdin == nil {
		return errors.New("Server control channel is unavailable")
	}
	_, err = b.stdin.Write(append(data, '\n'))
	return err
}

func (b *backend) call(ctx context.Context, message protocol.Message) (protocol.Message, error) {
	if err := ctx.Err(); err != nil {
		return protocol.Message{}, err
	}
	select {
	case <-b.done:
		return protocol.Message{}, errors.New("Server backend disconnected")
	default:
	}
	b.mu.Lock()
	if len(b.pending) >= 64 {
		b.mu.Unlock()
		return protocol.Message{}, errors.New("desktop control channel is full")
	}
	b.nextID++
	message.ID = b.nextID
	message.Kind = "request"
	result := make(chan protocol.Message, 1)
	b.pending[message.ID] = result
	b.mu.Unlock()
	defer func() { b.mu.Lock(); delete(b.pending, message.ID); b.mu.Unlock() }()
	if err := b.send(message); err != nil {
		return protocol.Message{}, err
	}
	select {
	case response := <-result:
		if response.Error != "" {
			return response, errors.New(response.Error)
		}
		return response, nil
	case <-b.done:
		return protocol.Message{}, errors.New("Server backend disconnected")
	case <-ctx.Done():
		return protocol.Message{}, ctx.Err()
	}
}

func (b *backend) close(explicit bool) {
	select {
	case <-b.done:
		return
	default:
	}
	if b.cmd == nil || b.cmd.Process == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_, _ = b.call(ctx, protocol.Message{Method: "quit", Explicit: explicit})
	b.stdin.Close()
	select {
	case <-b.done:
	case <-time.After(5 * time.Second):
		_ = b.cmd.Process.Kill()
		<-b.done
	}
}
