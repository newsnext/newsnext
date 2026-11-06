package server

import (
	"container/list"
	"crypto/sha256"
	"encoding/hex"
	"sync"
)

type htmlEntry struct {
	key  string
	body []byte
}
type htmlCache struct {
	mu      sync.Mutex
	entries map[string]*list.Element
	order   list.List
	size    int
}

func (c *htmlCache) rewrite(body []byte) ([]byte, error) {
	hash := sha256.Sum256(body)
	key := hex.EncodeToString(hash[:])
	c.mu.Lock()
	if element := c.entries[key]; element != nil {
		c.order.MoveToFront(element)
		result := element.Value.(htmlEntry).body
		c.mu.Unlock()
		return result, nil
	}
	c.mu.Unlock()
	rewritten, err := rewriteInsightHTML(body)
	if err != nil {
		return nil, err
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.entries == nil {
		c.entries = map[string]*list.Element{}
	}
	if element := c.entries[key]; element != nil {
		c.order.MoveToFront(element)
		return element.Value.(htmlEntry).body, nil
	}
	if len(rewritten) > 32<<20 {
		return rewritten, nil
	}
	c.entries[key] = c.order.PushFront(htmlEntry{key, rewritten})
	c.size += len(rewritten)
	for len(c.entries) > 64 || c.size > 32<<20 {
		last := c.order.Back()
		entry := last.Value.(htmlEntry)
		delete(c.entries, entry.key)
		c.size -= len(entry.body)
		c.order.Remove(last)
	}
	return rewritten, nil
}
