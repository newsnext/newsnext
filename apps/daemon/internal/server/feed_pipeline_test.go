package server

import (
	"fmt"
	"slices"
	"strings"
	"testing"
)

// Use the same Feed payload for validation, history writes and WebSocket delivery.
func BenchmarkFeedPipeline(b *testing.B) {
	items := make([]any, 500)
	for i := range items {
		items[i] = Object{"title": fmt.Sprintf("Article %d", i), "url": fmt.Sprintf("https://example.test/%d", i), "content": Object{"text": strings.Repeat("news ", 800)}}
	}
	input := Object{"result": Object{"items": items}, "params": Object{}, "fetchedAt": now(), "loadedAt": now()}
	b.Run("Validate500", func(b *testing.B) {
		for b.Loop() {
			if _, err := finalizeFeedCollection(b.Context(), input); err != nil {
				b.Fatal(err)
			}
		}
	})
	load, err := finalizeFeedCollection(b.Context(), input)
	if err != nil {
		b.Fatal(err)
	}
	load.Result.Feed = Object{"id": "test:articles", "version": 1}
	for _, rotate := range []bool{false, true} {
		name := "Unchanged"
		if rotate {
			name = "Changed"
		}
		b.Run("SQLite"+name, func(b *testing.B) {
			db := sdkCacheServer(b).database
			load := load
			load.Result.Items = slices.Clone(load.Result.Items)
			projection := &cardProjection{id: "card", createdAt: load.FetchedAt}
			for b.Loop() {
				load.FetchedAt++
				load.LoadedAt = load.FetchedAt
				if rotate {
					load.Result.Items[0] = raw(Object{"title": []any{fmt.Sprint(load.FetchedAt)}, "url": "https://example.test/0"})
				}
				projection.value = raw(cardSnapshot{Load: load})
				if _, _, err := db.retainContext(b.Context(), "scope", load, projection); err != nil {
					b.Fatal(err)
				}
			}
		})
	}
	b.Run("WebSocket", func(b *testing.B) {
		b.Setenv("NEWSNEXT_WEB_HOST", "127.0.0.1")
		app := browserTestApp(b)
		client := openCardSocket(b, b.Context(), app)
		cardID := id()
		client.send(Object{"type": "watch", "cardIds": []string{cardID}})
		client.batch(socketAction("liveCard.readSummaries", Object{"cardIds": []string{cardID}}))
		state := Object{"cardId": cardID, "content": Object{"items": load.Result.Items}}
		event := Event{Name: "liveCard.changed", Payload: Object{"cardId": cardID, "state": state}}
		b.SetBytes(int64(len(raw(event))))
		for b.Loop() {
			app.events.publish(event)
			if client.read()["name"] != "liveCard.changed" {
				b.Fatal("unexpected event")
			}
		}
	})
}
