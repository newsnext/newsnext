package app

import (
	"bytes"
	"context"
	"encoding/base64"
	"github.com/egoist/mygo/ui"
	"image"
	"image/png"
	"strings"
	"testing"
	"unicode/utf8"
)

func TestPeekAddressHostRetainsWebsiteIdentityAndPort(t *testing.T) {
	for address, expected := range map[string]string{
		"https://pythoncat.substack.com/p/article?q=1#part": "pythoncat.substack.com",
		"http://localhost:3012/article":                     "localhost:3012",
		"http://[::1]:8080/article":                         "[::1]:8080",
		"https://例子.测试/文章":                                  "例子.测试",
	} {
		if actual := peekAddressHost(address); actual != expected {
			t.Errorf("peekAddressHost(%q) = %q, want %q", address, actual, expected)
		}
	}
}

func TestPeekTitleKeepsOneBoundedUnicodeLine(t *testing.T) {
	if actual := peekTitle("  Python\n潮流\t周刊  "); actual != "Python 潮流 周刊" {
		t.Fatalf("title whitespace was not normalized: %q", actual)
	}
	title := peekTitle(strings.Repeat("新闻📰", 300))
	if !utf8.ValidString(title) || utf8.RuneCountInString(title) != 512 {
		t.Fatal("long website title was not bounded at a Unicode boundary")
	}
}

func TestPeekNavigationKeepsAnActiveAddressEdit(t *testing.T) {
	p := newPeekBrowser(nil)
	p.address.Set("https://example.com/first")
	p.setAddress("https://example.com/second")
	if p.addressDraft.Peek() != p.address.Peek() {
		t.Fatal("the address display did not follow navigation")
	}
	p.addressEditing.Set(true)
	p.addressDraft.Set("an unfinished edit")
	p.setAddress("https://example.com/third")
	if p.address.Peek() != "https://example.com/third" || p.addressDraft.Peek() != "an unfinished edit" {
		t.Fatal("navigation replaced the active address draft")
	}
}

func TestPeekMetadataResetCancelsThePreviousPage(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	metadata := peekMetadata{title: ui.NewSignal("Previous page"), icon: ui.NewSignal[*ui.Bitmap](nil), cancel: cancel}
	metadata.reset()
	if ctx.Err() != context.Canceled || metadata.cancel != nil || metadata.title.Peek() != "" || metadata.icon.Peek() != nil {
		t.Fatal("navigation retained stale page metadata or its pending request")
	}
}

func TestPeekFaviconAcceptsOnlyBounded32PixelPNG(t *testing.T) {
	encode := func(size int) []byte {
		t.Helper()
		var buffer bytes.Buffer
		if err := png.Encode(&buffer, image.NewRGBA(image.Rect(0, 0, size, size))); err != nil {
			t.Fatal(err)
		}
		return buffer.Bytes()
	}
	valid := encode(32)
	if decodePeekFavicon(base64.StdEncoding.EncodeToString(valid)) == nil {
		t.Fatal("valid favicon was rejected")
	}
	for name, value := range map[string]string{
		"empty":           "",
		"invalid base64":  "not an image!",
		"invalid PNG":     base64.StdEncoding.EncodeToString([]byte("not a PNG")),
		"wrong size":      base64.StdEncoding.EncodeToString(encode(64)),
		"oversized image": base64.StdEncoding.EncodeToString(append(valid, make([]byte, 16*1024)...)),
		"truncated image": base64.StdEncoding.EncodeToString(valid[:len(valid)/2]),
	} {
		t.Run(name, func(t *testing.T) {
			if decodePeekFavicon(value) != nil {
				t.Fatal("invalid favicon was accepted")
			}
		})
	}
}
