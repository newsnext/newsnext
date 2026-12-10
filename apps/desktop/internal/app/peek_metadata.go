package app

import (
	"bytes"
	"context"
	"image/png"
	"strings"
	"time"

	"github.com/MoeForge/moego/base64"
	"github.com/MoeForge/moego/json"
	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"
)

type peekMetadata struct {
	title  *ui.Signal[string]
	icon   *ui.Signal[*ui.Bitmap]
	cancel context.CancelFunc
}

func (m *peekMetadata) stop() {
	if m.cancel != nil {
		m.cancel()
		m.cancel = nil
	}
}

func (m *peekMetadata) reset() {
	m.stop()
	m.title.Set("")
	m.icon.Set(nil)
}

func peekTitle(title string) string {
	runes := []rune(strings.Join(strings.Fields(title), " "))
	return string(runes[:min(512, len(runes))])
}

// Decode icons in the website's own WebView so ICO/SVG and its session work
// without another HTTP client or native bindings in the website.
const peekMetadataScript = `
const url = location.href;
const title = document.title;
const links = [...document.querySelectorAll('link[rel~="icon"], link[rel="apple-touch-icon"]')];
const icons = [...new Set([...links.map(link => link.href), new URL('/favicon.ico', url).href])]
  .filter(value => { try { return ['http:', 'https:'].includes(new URL(value).protocol); } catch { return false; } }).slice(0, 3);
let icon = '';
for (const source of icons) {
  icon = await new Promise(resolve => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    const finish = value => { clearTimeout(timer); image.onload = image.onerror = null; resolve(value); };
    const timer = setTimeout(() => { image.src = ''; finish(''); }, 1200);
    image.onerror = () => finish('');
    image.onload = () => {
      try {
        if (!image.naturalWidth || !image.naturalHeight) return finish('');
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 32;
        const context = canvas.getContext('2d');
        if (!context) return finish('');
        const scale = Math.min(32 / image.naturalWidth, 32 / image.naturalHeight);
        const width = image.naturalWidth * scale, height = image.naturalHeight * scale;
        context.drawImage(image, (32 - width) / 2, (32 - height) / 2, width, height);
        finish(canvas.toDataURL('image/png').split(',')[1]);
      } catch { finish(''); }
    };
    image.src = source;
  });
  if (icon) break;
}
return JSON.stringify({url, title, icon});
`

func decodePeekFavicon(value string) *ui.Bitmap {
	data, err := base64.StdEncoding.DecodeString(value)
	if err != nil || len(data) > 16*1024 {
		return nil
	}
	size, err := png.DecodeConfig(bytes.NewReader(data))
	if err != nil || size.Width != 32 || size.Height != 32 {
		return nil
	}
	icon, _ := ui.DecodeBitmap(data)
	return icon
}

func (p *peekBrowser) loadMetadata() {
	m := &p.metadata
	m.stop()
	ctx, cancel := context.WithTimeout(p.app.ctx, 5*time.Second)
	m.cancel = cancel
	page := p.view.Peek().Page()
	go func() {
		defer cancel()
		result, err := page.EvalContext(ctx, peekMetadataScript)
		if err != nil || ctx.Err() != nil {
			return
		}
		var snapshot struct {
			URL, Title, Icon string
		}
		value, ok := result.(string)
		if !ok || len(value) > 64*1024 || json.Unmarshal([]byte(value), &snapshot) != nil {
			return
		}
		icon := decodePeekFavicon(snapshot.Icon)
		mygo.RunOnMain(func() {
			if ctx.Err() != nil || p.presence.Peek() != peekVisible || p.app.peek != p || snapshot.URL != page.URL() {
				return
			}
			m.cancel = nil
			if m.title.Peek() == "" {
				m.title.Set(peekTitle(snapshot.Title))
			}
			if icon != nil {
				m.icon.Set(icon)
			}
		})
	}()
}
