package cli

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"strconv"
	"strings"
	"time"

	"github.com/MoeForge/moego/json"
	"newsnext/cli/internal/ipc"
)

type logEntry struct {
	ID        int64  `json:"id"`
	Timestamp string `json:"timestamp"`
	Level     string `json:"level"`
	Target    string `json:"target"`
	Message   string `json:"message"`
}

type logBatch struct {
	PID     int        `json:"pid"`
	Entries []logEntry `json:"entries"`
}

func printLogs(output io.Writer, entries []logEntry, jsonMode, follow bool) error {
	if jsonMode && !follow {
		if entries == nil {
			entries = []logEntry{}
		}
		return printJSON(output, entries, false)
	}
	for _, entry := range entries {
		if jsonMode {
			if err := printJSON(output, entry, false); err != nil {
				return err
			}
		} else if _, err := fmt.Fprintf(output, "%s %s %s\n", entry.Timestamp, strings.ToUpper(entry.Level), entry.Message); err != nil {
			return err
		}
	}
	return nil
}

func runLogs(ctx context.Context, args arguments, config configuration, output io.Writer) error {
	limit := 50
	if value, ok := args.Values["limit"]; ok {
		limit, _ = strconv.Atoi(value) // Validated by parseArguments.
	}
	jsonMode := jsonOutput(args, terminalOutput(output))
	params := map[string]any{"limit": limit, "follow": args.Flags["follow"]}
	if !args.Flags["follow"] {
		request, cancel := context.WithTimeout(ctx, args.Timeout)
		defer cancel()
		result, err := ipc.Call(request, config.Endpoint, "logsFollow", params)
		if err != nil {
			return err
		}
		var batch logBatch
		if err := json.Unmarshal(result, &batch); err != nil {
			return err
		}
		return printLogs(output, batch.Entries, jsonMode, false)
	}
	var pid int
	var lastID int64
	started := false
	render := func(raw json.RawMessage, snapshot bool) error {
		var batch logBatch
		if err := json.Unmarshal(raw, &batch); err != nil {
			return err
		}
		if snapshot && batch.PID != pid {
			pid, lastID = batch.PID, 0
		}
		for _, entry := range batch.Entries {
			if entry.ID <= lastID {
				continue
			}
			if err := printLogs(output, []logEntry{entry}, jsonMode, true); err != nil {
				return err
			}
			lastID = entry.ID
		}
		return nil
	}
	for ctx.Err() == nil {
		// Transport interruptions may reconnect after the first snapshot. Output,
		// protocol and server errors must reach the caller instead of retrying.
		retry, err := func() (bool, error) {
			connection, err := ipc.Dial(ctx, config.Endpoint)
			if err != nil {
				return true, err
			}
			defer connection.Close()
			stop := context.AfterFunc(ctx, func() { connection.Close() })
			defer stop()
			_ = connection.SetDeadline(time.Now().Add(args.Timeout))
			data, _ := ipc.Encode(params)
			id := ipc.NewID()
			if err := ipc.WriteFrame(connection, ipc.Envelope{Type: "rpc", Message: ipc.Message{JSONRPC: "2.0", ID: id, Method: "logsFollow", Params: data}}, ipc.MaxFrame); err != nil {
				return true, err
			}
			ready := false
			var pending []json.RawMessage
			for {
				data, err := ipc.ReadFrame(connection, ipc.MaxFrame)
				if err != nil {
					var network net.Error
					return errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) || errors.As(err, &network), err
				}
				var frame ipc.Envelope
				if err := json.Unmarshal(data, &frame); err != nil {
					return false, err
				}
				if frame.Type != "rpc" || frame.Message.JSONRPC != "2.0" {
					return false, errors.New("Invalid RPC envelope")
				}
				message := frame.Message
				if message.Method == "logsChanged" {
					if !ready {
						pending = append(pending, message.Params)
					} else if err := render(message.Params, false); err != nil {
						return false, err
					}
				} else if message.ID == id && !ready {
					if message.Error != nil {
						return false, message.Error
					}
					if err := render(message.Result, true); err != nil {
						return false, err
					}
					for _, batch := range pending {
						if err := render(batch, false); err != nil {
							return false, err
						}
					}
					pending = nil
					ready, started = true, true
					_ = connection.SetDeadline(time.Time{})
				} else {
					return false, errors.New("Unexpected log RPC message")
				}
			}
		}()
		if ctx.Err() != nil {
			return nil
		}
		if !started || !retry {
			return err
		}
		select {
		case <-ctx.Done():
			return nil
		case <-time.After(500 * time.Millisecond):
		}
	}
	return nil
}
