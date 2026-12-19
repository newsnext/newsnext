package script

import (
	"context"

	"github.com/MoeForge/moejs"
)

// Register the execution-local processing methods used by SDK helpers and loaders.
func installProcessingHost(ctx context.Context, rt *moejs.Runtime, host Host) error {
	return rt.SetGlobal("__newsnextProcessing", Object{
		"hash":               hashHost(ctx),
		"nanoid":             nanoidHost(ctx, rt),
		"uuid":               uuidHost(ctx),
		"dateToMs":           dateToMsHost(ctx),
		"relativeDateToMs":   relativeDateToMsHost(ctx),
		"parseCompactNumber": parseCompactNumberHost(ctx),
		"stripHtml":          stripHTMLHost(ctx),
		"htmlToMarkdown":     markdownHTMLHost(ctx),
		"htmlDom":            domHTMLHost(ctx, rt),
		"parseRss":           parseRSSHost(ctx, rt, host.RSS),
	})
}
