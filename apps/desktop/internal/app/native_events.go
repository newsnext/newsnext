package app

import (
	"bufio"
	"context"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/MoeForge/moego/json"
)

type nativeEvent struct {
	Name    string          `json:"name"`
	Payload json.RawMessage `json:"payload"`
}

func (r nativeRPC) events(ctx context.Context, connected func() error, receive func(nativeEvent) bool) error {
	// Three heartbeat intervals allow for a temporarily busy connection.
	const idleTimeout = time.Minute
	stream, cancel := context.WithCancel(ctx)
	defer cancel()
	idle := time.AfterFunc(idleTimeout, cancel)
	defer idle.Stop()
	res, err := r.request(stream, "/api/events", http.MethodGet, nil)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("HTTP %d", res.StatusCode)
	}
	idle.Reset(idleTimeout)
	// Subscribe before reading the snapshot so changes during the read are queued.
	if err := connected(); err != nil {
		return err
	}
	scanner := bufio.NewScanner(res.Body)
	scanner.Buffer(make([]byte, 4096), 64<<20)
	for scanner.Scan() {
		idle.Reset(idleTimeout)
		data, ok := strings.CutPrefix(scanner.Text(), "data: ")
		if !ok {
			continue
		}
		var event nativeEvent
		if json.Unmarshal([]byte(data), &event) == nil && !receive(event) {
			return nil
		}
	}
	return scanner.Err()
}

func (r nativeRPC) watch(ctx context.Context, b *backend, refresh func(nativeRPC) error, receive func(nativeRPC, nativeEvent) error, unavailable func(error)) {
	for ctx.Err() == nil {
		var eventError error
		err := r.events(ctx, func() error { return refresh(r) }, func(event nativeEvent) bool {
			if event.Name == "daemon.webServerChanged" {
				return false
			}
			eventError = receive(r, event)
			return eventError == nil
		})
		if ctx.Err() != nil {
			return
		}
		if err == nil {
			err = eventError
		}
		unavailable(err)
		// Closed streams may have missed a listener-change event. Renew the
		// owned connection before reading fresh snapshots; never replay mutations.
		if connection, err := b.connection(ctx); err == nil {
			r = nativeRPC{connection.Backend, connection.Token}
		}
		timer := time.NewTimer(time.Second)
		select {
		case <-ctx.Done():
			timer.Stop()
			return
		case <-timer.C:
		}
	}
}
