package ipc

import (
	"bytes"
	"io"
	"testing"
)

func TestFrameBoundsAndTruncation(t *testing.T) {
	var frame bytes.Buffer
	if err := WriteFrame(&frame, map[string]any{"type": "test"}, MaxFrame); err != nil {
		t.Fatal(err)
	}
	data := append([]byte(nil), frame.Bytes()...)
	for _, cut := range []int{1, 3, len(data) - 1} {
		if _, err := ReadFrame(bytes.NewReader(data[:cut]), MaxFrame); err == nil || err == io.EOF {
			t.Errorf("truncation not detected at %d: %v", cut, err)
		}
	}
	if _, err := ReadFrame(bytes.NewReader([]byte{0xff, 0xff, 0xff, 0x7f}), MaxFrame); err == nil {
		t.Fatal("oversized frame accepted")
	}
}
