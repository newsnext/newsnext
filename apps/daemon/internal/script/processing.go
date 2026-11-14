package script

import (
	"bytes"
	"context"
	"fmt"

	"github.com/MoeForge/moejs"
	"golang.org/x/net/html/charset"
)

// Register the execution-local processing methods used by SDK helpers and loaders.
func installProcessingHost(ctx context.Context, rt *moejs.Runtime, host Host) error {
	return rt.SetGlobal("__newsnextProcessing", Object{
		"hash":           hashHost(ctx),
		"nanoid":         nanoidHost(ctx, rt),
		"uuid":           uuidHost(ctx),
		"stripHtml":      stripHTMLHost(ctx),
		"htmlToMarkdown": markdownHTMLHost(ctx),
		"extractHtml":    extractHTMLHost(ctx, rt),
		"htmlDom":        domHTMLHost(ctx, rt),
		"parseRss":       parseRSSHost(ctx, rt, host.RSS),

		"decodeText": moejs.NativeFunc(func(_ *moejs.Realm, _ moejs.Value, args []moejs.Value) (moejs.Value, error) {
			var data []byte
			if err := rt.ToGoInto(moejs.Arg(args, 0), &data); err != nil {
				return moejs.Undefined(), err
			}
			label := moejs.Arg(args, 1).String()
			encoding, name := charset.Lookup(label)
			if encoding == nil {
				return moejs.Undefined(), fmt.Errorf("Unsupported text encoding %q", label)
			}
			decoded, err := encoding.NewDecoder().Bytes(data)
			if err != nil {
				return moejs.Undefined(), err
			}
			if name == "utf-8" || name == "utf-16le" || name == "utf-16be" {
				decoded = bytes.TrimPrefix(decoded, []byte{0xef, 0xbb, 0xbf})
			}
			if err := ctx.Err(); err != nil {
				return moejs.Undefined(), err
			}
			return rt.FromGo(string(decoded))
		}),
	})
}
