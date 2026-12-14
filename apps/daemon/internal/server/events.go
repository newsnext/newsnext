package server

import (
	"os"
	"path/filepath"
	"sync"
	"time"

	"github.com/MoeForge/moego/json"
)

type eventBus struct {
	mu          sync.Mutex
	subscribers map[chan Event]bool
	closed      bool
}

func (b *eventBus) subscribe() (chan Event, func()) {
	b.mu.Lock()
	defer b.mu.Unlock()
	channel := make(chan Event, 64)
	if b.closed {
		close(channel)
		return channel, func() {}
	}
	if b.subscribers == nil {
		b.subscribers = map[chan Event]bool{}
	}
	b.subscribers[channel] = true
	return channel, func() {
		b.mu.Lock()
		defer b.mu.Unlock()
		if b.subscribers[channel] {
			delete(b.subscribers, channel)
			close(channel)
		}
	}
}
func (b *eventBus) publish(event Event) {
	b.mu.Lock()
	defer b.mu.Unlock()
	for channel := range b.subscribers {
		select {
		case channel <- event:
		default:
			delete(b.subscribers, channel)
			close(channel)
		}
	}
}
func (b *eventBus) close() {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.closed = true
	for channel := range b.subscribers {
		close(channel)
	}
	b.subscribers = nil
}

type LogEntry struct {
	ID        int64  `json:"id"`
	Timestamp string `json:"timestamp"`
	Level     string `json:"level"`
	Target    string `json:"target"`
	Message   string `json:"message"`
}
type logger struct {
	mu       sync.Mutex
	entries  []LogEntry
	sequence int64
	level    string
	file     *os.File
	bus      eventBus
}

func newLogger(directory string) (*logger, error) {
	if err := os.MkdirAll(directory, 0700); err != nil {
		return nil, err
	}
	file, err := os.OpenFile(filepath.Join(directory, "newsnext.log"), os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0600)
	if err != nil {
		return nil, err
	}
	return &logger{file: file, level: "info", entries: []LogEntry{}}, nil
}
func (l *logger) write(level, target, message string) {
	l.mu.Lock()
	levels := map[string]int{"trace": 0, "debug": 1, "info": 2, "warn": 3, "error": 4}
	if l.level == "off" || levels[level] < levels[l.level] {
		l.mu.Unlock()
		return
	}
	l.sequence++
	entry := LogEntry{l.sequence, time.Now().UTC().Format(time.RFC3339Nano), level, target, message}
	l.entries = append(l.entries, entry)
	if len(l.entries) > 500 {
		l.entries = l.entries[1:]
	}
	if l.file != nil {
		json.NewEncoder(l.file).Encode(entry)
	}
	l.mu.Unlock()
	l.bus.publish(Event{Name: "logsChanged", Payload: Object{"entries": []LogEntry{entry}}})
}
func (l *logger) list(limit int) []LogEntry {
	l.mu.Lock()
	defer l.mu.Unlock()
	if limit > len(l.entries) {
		limit = len(l.entries)
	}
	if limit < 0 {
		limit = 0
	}
	return append([]LogEntry{}, l.entries[len(l.entries)-limit:]...)
}
func (l *logger) close() {
	l.bus.close()
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.file != nil {
		l.file.Sync()
		l.file.Close()
		l.file = nil
	}
}
