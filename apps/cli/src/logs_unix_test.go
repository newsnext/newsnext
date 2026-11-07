//go:build !windows

package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"strings"
	"testing"
	"time"
)

type cancelingLogWriter struct {
	bytes.Buffer
	cancel context.CancelFunc
}

func (writer *cancelingLogWriter) Write(data []byte) (int, error) {
	n, err := writer.Buffer.Write(data)
	if strings.Count(writer.String(), "\n") >= 5 {
		writer.cancel()
	}
	return n, err
}

func TestLogFollowReconnectsWithoutReplayingEntries(t *testing.T) {
	endpoint := "/tmp/newsnext-log-" + newID()
	listener, err := net.Listen("unix", endpoint)
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	_ = listener.(*net.UnixListener).SetDeadline(time.Now().Add(4 * time.Second))
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	finished := make(chan error, 1)
	go func() {
		for session, snapshot := range []logBatch{
			{PID: 10, Entries: []logEntry{{ID: 1, Message: "one"}, {ID: 2, Message: "two"}}},
			{PID: 10, Entries: []logEntry{{ID: 2, Message: "two"}, {ID: 3, Message: "three"}, {ID: 4, Message: "four"}}},
			{PID: 20, Entries: []logEntry{{ID: 1, Message: "new process"}}},
		} {
			connection, err := listener.Accept()
			if err != nil {
				finished <- err
				return
			}
			_ = connection.SetDeadline(time.Now().Add(4 * time.Second))
			data, err := readFrame(connection, maxFrame)
			if err != nil {
				connection.Close()
				finished <- err
				return
			}
			var request envelope
			if err := json.Unmarshal(data, &request); err != nil {
				connection.Close()
				finished <- err
				return
			}
			if session == 0 {
				// A notification arriving before the snapshot must be buffered.
				params, _ := encode(logBatch{Entries: []logEntry{{ID: 3, Message: "three"}}})
				err = writeFrame(connection, envelope{Type: "rpc", Message: rpcMessage{JSONRPC: "2.0", Method: "logsChanged", Params: params}}, maxFrame)
			}
			if err == nil {
				result, _ := encode(snapshot)
				err = writeFrame(connection, envelope{Type: "rpc", Message: rpcMessage{JSONRPC: "2.0", ID: request.Message.ID, Result: result}}, maxFrame)
			}
			if session == 2 && err == nil {
				_, _ = io.Copy(io.Discard, connection)
			}
			connection.Close()
			if err != nil {
				finished <- err
				return
			}
		}
		finished <- nil
	}()
	output := &cancelingLogWriter{cancel: cancel}
	args, err := parseArguments([]string{"log", "--follow", "--json", "--limit", "2"})
	if err != nil {
		t.Fatal(err)
	}
	if err := runLogs(ctx, args, configuration{Endpoint: endpoint}, output); err != nil {
		t.Fatal(err)
	}
	if err := <-finished; err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(strings.TrimSpace(output.String()), "\n")
	if len(lines) != 5 {
		t.Fatalf("replayed or lost entries: %s", output.String())
	}
	for index, want := range []string{"one", "two", "three", "four", "new process"} {
		var entry logEntry
		if err := json.Unmarshal([]byte(lines[index]), &entry); err != nil || entry.Message != want {
			t.Fatalf("entry %d: %+v, %v", index, entry, err)
		}
	}
}

func TestLogFollowReturnsOutputAndInitialConnectionFailures(t *testing.T) {
	endpoint := "/tmp/newsnext-log-" + newID()
	args, err := parseArguments([]string{"log", "--follow", "--json"})
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	if err := runLogs(ctx, args, configuration{Endpoint: endpoint}, io.Discard); !unavailable(err) {
		t.Fatalf("initial connection failure was hidden: %v", err)
	}
	listener, err := net.Listen("unix", endpoint)
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	finished := make(chan error, 1)
	go func() {
		connection, err := listener.Accept()
		if err != nil {
			finished <- err
			return
		}
		defer connection.Close()
		data, err := readFrame(connection, maxFrame)
		if err != nil {
			finished <- err
			return
		}
		var request envelope
		if err := json.Unmarshal(data, &request); err != nil {
			finished <- err
			return
		}
		result, _ := encode(logBatch{PID: 10, Entries: []logEntry{{ID: 1, Message: "one"}}})
		finished <- writeFrame(connection, envelope{Type: "rpc", Message: rpcMessage{JSONRPC: "2.0", ID: request.Message.ID, Result: result}}, maxFrame)
	}()
	if err := runLogs(ctx, args, configuration{Endpoint: endpoint}, failedOutput{}); !errors.Is(err, io.ErrClosedPipe) {
		t.Fatalf("output failure was retried: %v", err)
	}
	if err := <-finished; err != nil {
		t.Fatal(err)
	}
}
