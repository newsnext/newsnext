package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"strings"
	"time"
)

func followLogs(ctx context.Context, c configuration, timeout time.Duration, output io.Writer) error {
	render := func(raw json.RawMessage) error {
		var entries struct {
			Entries []struct {
				Timestamp string `json:"timestamp"`
				Level     string `json:"level"`
				Message   string `json:"message"`
			} `json:"entries"`
		}
		if err := json.Unmarshal(raw, &entries); err != nil {
			return err
		}
		for _, entry := range entries.Entries {
			if _, err := fmt.Fprintf(output, "%s %s %s\n", entry.Timestamp, strings.ToUpper(entry.Level), entry.Message); err != nil {
				return err
			}
		}
		return nil
	}
	for ctx.Err() == nil {
		session := func() error {
			connection, err := dial(ctx, c.Endpoint)
			if err != nil {
				return err
			}
			defer connection.Close()
			stop := context.AfterFunc(ctx, func() { connection.Close() })
			defer stop()
			_ = connection.SetReadDeadline(time.Now().Add(timeout))
			params, _ := encode(map[string]any{})
			id := newID()
			if err := writeFrame(connection, envelope{Type: "rpc", Message: rpcMessage{JSONRPC: "2.0", ID: id, Method: "logsFollow", Params: params}}, maxFrame); err != nil {
				return err
			}
			for {
				data, err := readFrame(connection, maxFrame)
				if err != nil {
					return err
				}
				var frame envelope
				if err := json.Unmarshal(data, &frame); err != nil {
					return err
				}
				message := frame.Message
				if message.Method == "logsChanged" {
					if err := render(message.Params); err != nil {
						return err
					}
				} else if message.ID == id {
					if message.Error != nil {
						return message.Error
					}
					if err := render(message.Result); err != nil {
						return err
					}
					_ = connection.SetReadDeadline(time.Time{})
				}
			}
		}
		_ = session()
		select {
		case <-ctx.Done():
			return nil
		case <-time.After(500 * time.Millisecond):
		}
	}
	return nil
}
