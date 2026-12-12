package server

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"maps"
	"net/http"
	"sync"
	"time"

	"github.com/MoeForge/moego/json"
	"github.com/coder/websocket"
)

func (w *webServer) cardSocket(response http.ResponseWriter, request *http.Request, origin string, port int, accessChanged <-chan struct{}) {
	// HTTP shutdown does not wait for upgraded connections. Keep the workspace
	// alive until the socket, its reader and all outstanding calls have stopped.
	app := w.app
	if !app.tryBeginRequest() {
		response.WriteHeader(http.StatusServiceUnavailable)
		return
	}
	defer app.requests.Done()

	conn, err := websocket.Accept(response, request, &websocket.AcceptOptions{
		CompressionMode:      websocket.CompressionNoContextTakeover,
		CompressionThreshold: webCompressionThreshold,
	})
	if err != nil {
		return
	}
	conn.SetReadLimit(webInputLimit)
	ctx, cancel := context.WithCancel(app.ctx)
	var workers sync.WaitGroup
	defer func() {
		cancel()
		conn.CloseNow()
		workers.Wait()
	}()
	write := func(frame any) bool {
		data, err := json.Marshal(frame)
		if err != nil {
			return false
		}
		deadline, stop := context.WithTimeout(ctx, webStreamWriteTimeout)
		defer stop()
		return conn.Write(deadline, websocket.MessageText, data) == nil
	}
	events, unsubscribe := app.Subscribe()
	defer unsubscribe()
	initial := app.workspace.initialEvent()
	if !streamActive(accessChanged) || !write(initial) {
		return
	}

	// One owner for watches, pending calls and writes. A slow refresh can finish
	// out of order without delaying snapshots or cancellation on this connection.
	streamID := id()
	watched := map[string]bool{}
	pending := map[string]context.CancelFunc{}
	inputs := make(chan Object)
	replies := make(chan cardSocketReply)
	workers.Go(func() {
		defer cancel()
		for {
			kind, data, err := conn.Read(ctx)
			if err != nil || kind != websocket.MessageText {
				return
			}
			var input Object
			if json.Unmarshal(data, &input) != nil || validate("cardSocket.input", input) != nil {
				return
			}
			select {
			case inputs <- input:
			case <-ctx.Done():
				return
			}
		}
	})

	ticker := time.NewTicker(webStreamHeartbeat)
	defer ticker.Stop()
	for streamActive(accessChanged) {
		select {
		case <-ctx.Done():
			return
		case <-accessChanged:
			continue
		case <-ticker.C:
			if !write(nil) {
				return
			}
		case event, ok := <-events:
			if !ok {
				return
			}
			if event.skipWebStream(streamID, false) {
				continue
			}
			if event.Name == "liveCard.changed" {
				payload := object(event.Payload)
				if !watched[text(payload["cardId"])] {
					summary := maps.Clone(object(payload["state"]))
					delete(summary, "content")
					event = Event{Name: "liveCard.summary", Payload: summary}
				}
			}
			if !write(event) {
				return
			}
		case input := <-inputs:
			requestID := text(input["id"])
			switch input["type"] {
			case "watch":
				clear(watched)
				for _, cardID := range array(input["cardIds"]) {
					watched[text(cardID)] = true
				}
			case "cancel":
				if stop := pending[requestID]; stop != nil {
					stop()
					// Keep the slot occupied until the worker exits.
					pending[requestID] = nil
				}
			case "call":
				if !streamActive(accessChanged) {
					continue
				}
				if _, exists := pending[requestID]; exists {
					return
				}
				if len(pending) >= maxPendingWebCalls {
					if !write(cardSocketReply{ID: requestID, Error: errorValue(fail("RPC_OVERLOADED", "Too many outstanding requests"))}) {
						return
					}
					continue
				}
				call, stop := context.WithCancel(ctx)
				pending[requestID] = stop
				workers.Go(func() {
					reply := app.callCardSocket(call, input, origin, streamID)
					select {
					case replies <- reply:
					case <-ctx.Done():
					}
				})
			}
		case reply := <-replies:
			if stop := pending[reply.ID]; stop != nil {
				stop()
			} else {
				reply = cardSocketReply{ID: reply.ID, Error: errorValue(context.Canceled)}
			}
			delete(pending, reply.ID)
			if !write(reply) {
				return
			}
		}
	}
	if event, changed := w.portChangeEvent(port); changed {
		write(event)
	}
}

type cardSocketReply struct {
	ID        string `json:"id"`
	Result    any    `json:"result,omitempty"`
	ItemsHash string `json:"itemsHash,omitempty"`
	Error     *Error `json:"error,omitempty"`
}

func (s *Server) callCardSocket(ctx context.Context, input Object, origin, streamID string) cardSocketReply {
	reply := cardSocketReply{ID: text(input["id"])}
	// The generated cardSocket.input schema restricts methods and actions before dispatch.
	result, err := s.webCall(ctx, text(input["method"]), object(input["params"]), origin, streamID)
	if err != nil {
		reply.Error = errorValue(err)
		return reply
	}
	state, _ := result.(Object)
	content, ok := state["content"].(Object)
	if !ok {
		reply.Result = result
		return reply
	}
	// The same state may already be queued for other subscribers. Project only
	// this reply and reuse the encoded items when the caller needs their bytes.
	items, err := json.Marshal(content["items"])
	if err != nil {
		reply.Error = errorValue(err)
		return reply
	}
	sum := sha256.Sum256(items)
	reply.ItemsHash = hex.EncodeToString(sum[:])
	content = maps.Clone(content)
	if input["knownItems"] == reply.ItemsHash {
		delete(content, "items")
	} else {
		content["items"] = json.RawMessage(items)
	}
	state = maps.Clone(state)
	state["content"] = content
	reply.Result = state
	return reply
}
