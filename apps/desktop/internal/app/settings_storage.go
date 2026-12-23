package app

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/egoist/mygo"
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
	"newsnext/desktop/internal/app/locales"
)

type storageRetention struct {
	History  string `json:"history"`
	Read     string `json:"read"`
	Detached string `json:"detached"`
	Missing  string `json:"missing"`
	Removed  string `json:"removed"`
}

type storageUsage struct {
	Free      int64            `json:"free"`
	Sidecars  int64            `json:"sidecars"`
	History   int64            `json:"history"`
	Cache     int64            `json:"cache"`
	Workspace int64            `json:"workspace"`
	Retention storageRetention `json:"retention"`
}

// Source identifiers cannot contain a colon.
const (
	detachedHistory = ":detached"
	missingHistory  = ":missing"
	removedHistory  = ":removed"
)

func specialHistory(id string) bool {
	return id == detachedHistory || id == missingHistory || id == removedHistory
}

type storagePreview struct {
	RemovedFeeds   map[string]bool             `json:"removedFeeds"`
	MissingSources map[string]bool             `json:"missingSources"`
	HistoryTitles  map[string]string           `json:"historyTitles"`
	Read           map[string]int64            `json:"read"`
	Requests       int64                       `json:"requests"`
	Streams        map[string]map[string]int64 `json:"streams"`
	FeedIDs        map[string]string           `json:"feedIds"`
	CardTitles     map[string][]string         `json:"cardTitles"`
	Titles         map[string]string           `json:"titles"`
	groups         map[string][]storageRow
}

type storageRow struct {
	id, title, feed string
	cards           int
	sizes           map[string]int64
	selected        *ui.Signal[bool]
}

func storagePeriod(period string) string {
	if period == "all" {
		return settingsText("storageAll")
	}
	return settingsText("storage" + period)
}

func (p *storagePreview) title(id string) string {
	switch id {
	case detachedHistory:
		return settingsText("storageDetached")
	case missingHistory:
		return settingsText("storageMissing")
	case removedHistory:
		return settingsText("storageRemovedFeed")
	}
	if name := strings.TrimSpace(p.Titles[id]); name != "" {
		return name
	}
	if _, key, ok := strings.Cut(id, ":"); ok && key != "" {
		return key
	}
	return id
}

func (p *storagePreview) prepare(previous *storagePreview, period string) {
	selected := map[string]bool{}
	if previous != nil {
		for _, group := range previous.groups {
			for _, row := range group {
				selected[row.id] = row.selected.Peek()
			}
		}
	}

	p.groups = make(map[string][]storageRow)
	totals := map[string]map[string]int64{}
	for id, sizes := range p.Streams {
		feed := p.FeedIDs[id]
		source, _, ok := strings.Cut(feed, ":")
		if !ok || source == "" {
			continue
		}
		names := p.CardTitles[id]
		// A missing definition takes precedence so a stream never counts twice.
		group := source
		if p.MissingSources[source] {
			group = missingHistory
		} else if p.RemovedFeeds[feed] {
			group = removedHistory
		} else if len(names) == 0 {
			group = detachedHistory
		}
		if totals[group] == nil {
			totals[group] = map[string]int64{}
		}
		for period, n := range sizes {
			totals[group][period] += n
		}
		title := strings.TrimSpace(strings.Join(names, " · "))
		if title == "" {
			title = p.HistoryTitles[id]
		}
		if title == "" {
			title = p.title(feed)
		}
		row := storageRow{id: id, title: title, cards: len(names), sizes: sizes, selected: ui.NewSignal(selected[id] && sizes[period] > 0)}
		if specialHistory(group) {
			row.feed = feed
		}
		p.groups[group] = append(p.groups[group], row)
	}
	for id, sizes := range totals {
		p.groups[""] = append(p.groups[""], storageRow{id: id, title: p.title(id), sizes: sizes, selected: ui.NewSignal(selected[id] && sizes[period] > 0)})
	}
	for _, rows := range p.groups {
		sort.Slice(rows, func(i, j int) bool {
			a, b := rows[i], rows[j]
			if specialHistory(a.id) != specialHistory(b.id) {
				return specialHistory(a.id)
			}
			if a.sizes["all"] == b.sizes["all"] {
				return a.id < b.id
			}
			return a.sizes["all"] > b.sizes["all"]
		})
	}
}

func storageDates(d ui.DateRange) settingsObject {
	midnight := func(t time.Time) time.Time { return time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, time.Local) }
	return settingsObject{"start": midnight(d.Start).UnixMilli(), "end": midnight(d.End).AddDate(0, 0, 1).UnixMilli()}
}

func (st *storageSettings) periodLabel() string {
	if st.period.Get() != "custom" {
		return storagePeriod(st.period.Get())
	}
	d := st.dates.Get()
	return d.Start.Format(time.DateOnly) + " – " + d.End.Format(time.DateOnly)
}

func (st *storageSettings) back() {
	if st.source.Peek() != "" {
		st.source.Set("")
	} else {
		st.manage.Set(false)
	}
}

type storageItem struct{ category, label, help string }

var historyStorage = storageItem{"history", "storageHistoryOption", "storageHistoryHelp"}
var readStorage = storageItem{"read", "storageReadOption", "storageReadHelp"}
var requestStorage = storageItem{"requests", "storageRequestsOption", "storageRequestsHelp"}

type storageSettings struct {
	summary                          *ui.Memo[storageSummary]
	usage                            *ui.Signal[storageUsage]
	preview                          *ui.Signal[*storagePreview]
	source, period, feedback         *ui.Signal[string]
	dates                            *ui.Signal[ui.DateRange]
	manage, rules, loading, cleaning *ui.Signal[bool]
	cancel                           context.CancelFunc
	sourceScroll                     *ui.ScrollState
}

func newStorageSettings() storageSettings {
	today := time.Now()
	return storageSettings{
		usage:        ui.NewSignal(storageUsage{}),
		preview:      ui.NewSignal[*storagePreview](nil),
		sourceScroll: ui.NewScrollState(),
		source:       ui.NewSignal(""),
		dates:        ui.NewSignal(ui.DateRange{Start: today.AddDate(0, 0, -29), End: today}),
		period:       ui.NewSignal("all"),
		feedback:     ui.NewSignal(""),
		manage:       ui.NewSignal(false), rules: ui.NewSignal(false),
		loading:  ui.NewSignal(false),
		cleaning: ui.NewSignal(false),
	}
}

func (settings *nativeSettings) cancelStorageLoad() {
	st := &settings.storage
	if st.cancel != nil {
		st.cancel()
		st.cancel = nil
	}
	st.loading.Set(false)
}

func (settings *nativeSettings) loadStorage() {
	settings.refreshStorage(nil)
}

func (settings *nativeSettings) refreshStorage(previous *storagePreview) {
	if settings.ctx == nil || settings.ctx.Err() != nil || settings.rpc.Peek().backend == "" || settings.tab.Peek() != settingsTabIndex("data") {
		return
	}
	settings.cancelStorageLoad()
	st := &settings.storage
	ctx, cancel := context.WithCancel(settings.ctx)
	st.cancel = cancel
	rpc := settings.rpc.Peek()
	detail := st.manage.Peek()
	dates := storageDates(st.dates.Peek())
	if detail && previous == nil {
		st.preview.Set(nil)
	}
	st.loading.Set(true)
	go func() {
		var usage storageUsage
		var preview storagePreview
		var err error
		if previous == nil {
			err = rpc.call(ctx, "app.storageUsage", settingsObject{}, &usage)
		}
		if err == nil && detail {
			err = rpc.call(ctx, "app.storagePreview", settingsObject{"range": dates}, &preview)
		}
		settingsMain(func() {
			if ctx.Err() != nil || settings.app.settings != settings {
				return
			}
			st.loading.Set(false)
			if err != nil {
				st.preview.Set(nil)
				settings.error.Set(err.Error())
				return
			}
			if previous == nil {
				st.usage.Set(usage)
			}
			if detail {
				preview.prepare(previous, st.period.Peek())
				if len(preview.groups[st.source.Peek()]) == 0 {
					st.source.Set("")
				}
				st.preview.Set(&preview)
			}
		})
	}()
}

func storageSize(n int64) string {
	const kiB, miB, giB, tiB = 1 << 10, 1 << 20, 1 << 30, 1 << 40
	switch {
	case n < kiB:
		return fmt.Sprintf("%d B", n)
	case n < miB:
		return fmt.Sprintf("%.1f KiB", float64(n)/kiB)
	case n < giB:
		return fmt.Sprintf("%.1f MiB", float64(n)/miB)
	case n < tiB:
		return fmt.Sprintf("%.2f GiB", float64(n)/giB)
	default:
		return fmt.Sprintf("%.2f TiB", float64(n)/tiB)
	}
}

func (settings *nativeSettings) storageView() {
	st := &settings.storage
	settingsHeading("storageUsage")
	settingsGroup(func() {
		ui.Column().Style(s.Width(s.Fill), s.Padding(settingsRowInset), s.Gap(settingsRowInset)).Children(func() {
			ui.Row().Style(s.Width(s.Fill), s.Align(s.Center)).Children(func() {
				settingsLabel(func() string {
					if n := st.usage.Get().total(); n > 0 {
						return storageSize(n)
					}
					return "—"
				}).Style(s.Grow(1), s.FontSize(settingsTextSize(20)), s.FontWeight(600))
				settingsAction(settingsText("storageManage")).OnClick(func() {
					st.feedback.Set("")
					st.sourceScroll.ScrollTo(0, 0)
					st.manage.Set(true)
					settings.loadStorage()
				})
			})
			st.bar()
		})
	})
	settingsHeading("storageAuto")
	settingsGroup(func() {
		settings.retentionRow(historyStorage, "storageAutoHistoryHelp", false)
		settings.retentionRow(readStorage, "storageAutoReadHelp", false)
		ui.ButtonBase().Label(settingsText("storageRules")).Style(
			s.Width(s.Fill), s.Height(44), s.Padding(0, settingsRowInset), s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(uiInsetPanel), s.Radius(settingsGroupRadius), s.Hover(s.Background(s.Palette.SurfaceHover)),
		).OnClick(func() { st.rules.Set(!st.rules.Peek()) }).Children(func() {
			settingsLabel(settingsText("storageRules")).Style(s.Grow(1))
			settingsLabel(func() string {
				n := st.usage.Get().Retention.ruleCount()
				if n == 0 {
					return ""
				}
				return locales.StorageRuleCount(fmt.Sprint(n))
			}).Style(s.TextColor(settingsInk(settingsInkTextFaint)))
			ui.Text(func() string {
				if st.rules.Get() {
					return "⌄"
				}
				return "›"
			}).Style(s.FontSize(settingsTextSize(18)), s.TextColor(settingsInk(settingsInkTextFaint)))
		})
		ui.Show(st.rules, func() {
			ui.Column().Style(s.Width(s.Fill), s.Padding(0, 0, uiInsetPanel, uiInsetPanel)).Children(func() {
				for _, item := range retentionRules {
					settings.retentionRow(item, item.help, true)
				}
			})
		})
	})
}

var retentionRules = []storageItem{
	{"detached", "storageUnlinkedRule", "storageDetachedHelp"},
	{"missing", "storageMissingRule", "storageMissingHelp"},
	{"removed", "storageRemovedFeed", "storageRemovedHelp"},
}

func (r storageRetention) ruleCount() int {
	n := 0
	for _, item := range retentionRules {
		if r.value(item.category) != "" {
			n++
		}
	}
	return n
}

func (r storageRetention) value(category string) string {
	switch category {
	case "history":
		return r.History
	case "read":
		return r.Read
	case "detached":
		return r.Detached
	case "missing":
		return r.Missing
	case "removed":
		return r.Removed
	}
	return ""
}

func retentionLabel(days string) string {
	if days == "1" {
		return settingsText("storageOneDay")
	}
	if days == "" || days == "forever" {
		return settingsText("storageForever")
	}
	return locales.StorageDays(days)
}

var retentionPeriods = []string{"1", "3", "7", "14", "30", "90", "180", "365", "forever"}

func (settings *nativeSettings) retentionRow(item storageItem, help string, rule bool) {
	st := &settings.storage
	ui.Row().Key(item.label).Style(s.Width(s.Fill), s.Height(44), s.Padding(0, settingsRowInset), s.Align(s.Center), s.Gap(uiInsetPanel)).Children(func() {
		title := settingsLabel(settingsText(item.label)).Style(s.MinWidth(0), s.SingleLine(true))
		ui.Box().Style(s.Grow(1))
		settingsHelpAfter(func() string { return settingsText(help) }, &title)
		settingsPickerMenu(item.label, false, func() string {
			if days := st.usage.Get().Retention.value(item.category); days != "" {
				return days
			}
			if rule {
				return "inherit"
			}
			return "forever"
		}, func() []settingsChoice {
			var choices []settingsChoice
			if rule {
				r := st.usage.Get().Retention
				period := retentionLabel(r.History)
				label := settingsText("storageDefault") + " · " + period
				if r.value(item.category) != "" {
					label = locales.StorageResetPeriod(period)
				}
				choices = append(choices, settingsChoice{value: "inherit", label: label})
			}
			for _, days := range retentionPeriods {
				choices = append(choices, settingsChoice{value: days, label: retentionLabel(days)})
			}
			return choices
		}, func(days string) { settings.changeRetention(item, days) })
	})
}

type storageSummary struct {
	eligible, selected int64
	count, chosen      int
}

func (st *storageSettings) summarize() storageSummary {
	var sum storageSummary
	if p := st.preview.Get(); p != nil {
		period := st.period.Get()
		for _, r := range p.groups[st.source.Get()] {
			n := r.sizes[period]
			if n == 0 {
				continue
			}
			sum.count++
			sum.eligible += n
			if r.selected.Get() {
				sum.chosen++
				sum.selected += n
			}
		}
	}
	return sum
}

func (settings *nativeSettings) storageFooter() {
	st := &settings.storage
	c := ui.Current()
	ui.Column().Style(s.Width(s.Fill), s.NoShrink(true), s.Padding(uiInsetPanel, settingsPageInset, uiInsetReading), s.Gap(uiInsetPanel)).Children(func() {
		ui.Show(func() bool { return st.feedback.Get() != "" }, func() { settingsLabel(func() string { return settingsText(st.feedback.Get()) }).Role(ui.RoleStatus) })
		ui.Button(func() string {
			if st.cleaning.Get() {
				return settingsText("storageWorking")
			}
			if st.loading.Get() {
				return settingsText("storagePreview")
			}
			if n := st.summary.Get().selected; n > 0 {
				return st.periodLabel() + " · " + locales.StorageSelected(storageSize(n))
			}
			if st.summary.Get().eligible == 0 {
				return settingsText("storageEmpty")
			}
			if id := st.source.Get(); id != "" && !specialHistory(id) {
				return settingsText("storagePickCard")
			}
			return settingsText("storagePickHistory")
		}).Style(s.Width(s.Fill), s.Height(36), s.Radius(settingsFieldRadius), s.FontSize(settingsTextSize(13)), s.FontWeight(500), s.BorderWidth(0), s.Dynamic(func() s.Attr {
			theme := c.Theme()
			if st.summary.Get().selected == 0 || st.loading.Get() {
				return s.Of(s.Background(settingsInkForTheme(theme, settingsInkGroup)), s.TextColor(settingsInkForTheme(theme, settingsInkTextMuted)))
			}
			return s.Of(s.Background(theme.Accent), s.TextColor(theme.AccentText))
		})).DimDisabled(false).Disabled(func() bool {
			return settings.busy.Get() || settings.rpc.Get().backend == "" || st.loading.Get() || st.summary.Get().selected == 0
		}).OnClick(func() { settings.cleanStorage(historyStorage) })
	})
}

func (settings *nativeSettings) storageDetail() {
	st := &settings.storage
	ui.DynamicOn(st.preview.Get, func(p *storagePreview) {
		if p == nil {
			return
		}
		source := st.source.Peek()
		rows := p.groups[source]
		ui.Row().Style(s.Width(s.Fill), s.Gap(uiInsetReading), s.Align(s.Center)).Children(func() {
			st.ring(rows)
			ui.Column().Style(s.Grow(1), s.MinWidth(0), s.Align(s.Start), s.Gap(uiInsetPanel)).Children(func() {
				settingsLabel(settingsText("storageRange")).Style(s.FontWeight(600))
				ui.DynamicOn(func() string { return settingsText("storage7") }, func(_ string) {
					settingsSegments("storagePeriod", []string{"7", "30", "90", "all", "custom"}, []string{settingsText("storage7"), settingsText("storage30"), settingsText("storage90"), settingsText("storageAll"), settingsText("storageCustom")}, st.period.Get, func(v string) {
						st.period.Set(v)
						st.feedback.Set("")
						for _, group := range p.groups {
							for _, r := range group {
								if r.sizes[v] == 0 {
									r.selected.Set(false)
								}
							}
						}
					})
				})
				ui.Show(func() bool { return st.period.Get() == "custom" }, func() {
					ui.DateRangeInput(st.dates).Label(settingsText("storageCustom")).OnChange(func() { st.feedback.Set(""); settings.refreshStorage(st.preview.Peek()) })
				})
				help := "storageExplain"
				switch source {
				case detachedHistory:
					help = "storageDetachedHelp"
				case missingHistory:
					help = "storageMissingHelp"
				case removedHistory:
					help = "storageRemovedHelp"
				}
				settingsLabel(settingsText(help)).Style(s.Width(s.Fill), s.FontSize(settingsTextSize(12)), s.TextColor(settingsInk(settingsInkTextMuted)))
			})
		})
		st.selectionList(rows, source)
		if source != "" {
			return
		}
		settingsHeading("storageQuick")
		settingsGroup(func() {
			for _, item := range []storageItem{readStorage, requestStorage} {
				count := func() int64 {
					if item.category == "read" {
						return p.Read[st.period.Get()]
					}
					return p.Requests
				}
				settingsRow(item.label, item.help, func() {
					settingsLabel(func() string {
						label := locales.StorageRecords(fmt.Sprint(count()))
						if item.category == "read" {
							return st.periodLabel() + " · " + label
						}
						return label
					}).Style(s.TextColor(settingsInk(settingsInkTextMuted)))
					settingsAction(settingsText("storageClear")).Disabled(func() bool { return st.loading.Get() || count() == 0 }).OnClick(func() { settings.cleanStorage(item) })
				})
			}
		})
	})
}

func (st *storageSettings) selectionList(rows []storageRow, source string) {
	sources := source == ""
	ui.Row().Style(s.Width(s.Fill), s.Height(46), s.Align(s.Center)).Children(func() {
		heading := "storageSources"
		switch {
		case specialHistory(source):
			heading = "storageHistoryList"
		case !sources:
			heading = "storageCards"
		case len(rows) > 0 && specialHistory(rows[0].id):
			heading = "storageGroups"
		}
		settingsLabel(func() string {
			sum := st.summary.Get()
			if sum.chosen > 0 {
				return fmt.Sprintf("%s  ·  %s %d / %d", settingsText(heading), settingsText("storageChosen"), sum.chosen, sum.count)
			}
			return settingsText(heading)
		}).Style(s.Grow(1), s.PaddingLeft(settingsRowInset), s.TextColor(settingsInk(settingsInkTextMuted)))
		settingsAction(func() string {
			if sum := st.summary.Get(); sum.chosen > 0 && sum.chosen == sum.count {
				return settingsText("storageDeselect")
			}
			return settingsText("storageSelectAll")
		}).Disabled(func() bool { return st.summary.Get().eligible == 0 }).OnClick(func() {
			sum := st.summary.Peek()
			selectAll := sum.chosen < sum.count
			st.feedback.Set("")
			for _, r := range rows {
				r.selected.Set(selectAll && r.sizes[st.period.Peek()] > 0)
			}
		})
	})
	ui.DynamicOn(st.period.Get, func(period string) {
		// Pin exceptional groups above the ordinary Sources, retaining ring colors.
		var special, regular []int
		for i, row := range rows {
			if row.sizes[period] == 0 {
				continue
			}
			if specialHistory(row.id) {
				special = append(special, i)
			} else {
				regular = append(regular, i)
			}
		}
		if len(special)+len(regular) == 0 {
			settingsGroup(func() { settingsLabel(settingsText("storageEmpty")).Style(s.Padding(settingsRowInset)) })
			return
		}
		render := func(indices []int) {
			if len(indices) == 0 {
				return
			}
			sort.SliceStable(indices, func(i, j int) bool { return rows[indices[i]].sizes[period] > rows[indices[j]].sizes[period] })
			settingsGroup(func() {
				for _, i := range indices {
					st.itemRow(rows[i], i, sources)
				}
			})
		}
		render(special)
		if len(special) > 0 && len(regular) > 0 {
			settingsHeading("storageSources")
		}
		render(regular)
	})
}

func (settings *nativeSettings) changeRetention(item storageItem, days string) {
	parent := settings.app.settingsWindow
	effective := days
	if days == "inherit" {
		effective = settings.storage.usage.Peek().Retention.History
	}
	var result storageRetention
	applied := false
	settings.run(func(ctx context.Context, rpc nativeRPC) error {
		if effective != "forever" && effective != "" {
			response, err := mygo.Dialog.Message(mygo.MessageOptions{
				Parent: parent, Type: mygo.MessageWarning, Title: settingsText("storageConfirmAuto"),
				Message: settingsText(item.label) + " · " + retentionLabel(effective) + "\n" + settingsText(item.help) + "\n" + settingsText("storageWarning"),
				Buttons: []string{settingsText("cancel"), settingsText("storageEnable")}, DestructiveButtons: []int{1},
			})
			if err != nil || response.Button != 1 {
				return err
			}
		}
		err := rpc.call(ctx, "app.storageRetention", settingsObject{"category": item.category, "days": days}, &result)
		applied = err == nil
		return err
	}, func() {
		if applied {
			u := settings.storage.usage.Peek()
			u.Retention = result
			settings.storage.usage.Set(u)
		}
	})
}

func (settings *nativeSettings) cleanStorage(item storageItem) {
	st := &settings.storage
	period := st.period.Peek()
	title := settingsText(item.label)
	help := settingsText(item.help)
	request := settingsObject{"category": item.category, "olderThan": period}
	if item.category == "requests" {
		request["olderThan"] = "all"
	} else {
		title += " · " + ui.Untrack(st.periodLabel)
		if period == "custom" {
			request["range"] = storageDates(st.dates.Peek())
		}
	}
	if item.category == "history" {
		p := st.preview.Peek()
		source := st.source.Peek()
		ids, names := p.selection(source, period)
		if len(ids) == 0 {
			return
		}
		if source != "" {
			title = p.title(source) + " · " + title
		}
		var missing, removed bool
		for _, id := range ids {
			if len(p.CardTitles[id]) == 0 {
				continue
			}
			feed := p.FeedIDs[id]
			provider, _, _ := strings.Cut(feed, ":")
			missing = missing || p.MissingSources[provider]
			removed = removed || p.RemovedFeeds[feed]
		}
		if missing {
			help += "\n" + settingsText("storageMissingHelp")
		}
		if removed {
			help += "\n" + settingsText("storageRemovedHelp")
		}
		request["streamKeys"] = ids
		title += " · " + locales.StorageEstimate(storageSize(st.summary.Peek().selected)) + "\n" + strings.Join(names[:min(6, len(names))], "\n")
		if len(names) > 6 {
			title += fmt.Sprintf("\n… (+%d)", len(names)-6)
		}
	}
	dialog := mygo.MessageOptions{
		Parent: settings.app.settingsWindow, Type: mygo.MessageWarning, Title: settingsText("storageCategory"),
		Message: title + "\n" + help + "\n\n" + settingsText("storageWarning"),
		Buttons: []string{settingsText("cancel"), settingsText("storageConfirm")}, DestructiveButtons: []int{1},
	}
	st.feedback.Set("")
	settings.run(func(ctx context.Context, rpc nativeRPC) error {
		response, err := mygo.Dialog.Message(dialog)
		if err != nil || response.Button != 1 {
			return err
		}
		if err = ctx.Err(); err != nil {
			return err
		}
		settingsMain(func() {
			if ctx.Err() == nil {
				settings.cancelStorageLoad()
				st.cleaning.Set(true)
			}
		})
		var result struct {
			Removed   int64 `json:"removed"`
			Compacted bool  `json:"compacted"`
		}
		err = rpc.call(ctx, "app.cleanStorage", request, &result)
		feedback := "storageDone"
		switch {
		case err != nil:
			feedback = ""
			err = fmt.Errorf("%s %w", settingsText("storageFailed"), err)
		case !result.Compacted:
			feedback = "storagePartial"
		case result.Removed == 0:
			feedback = "storageEmpty"
		}
		// A failed action may already have committed a deletion.
		settingsMain(func() {
			if ctx.Err() == nil {
				st.cleaning.Set(false)
				st.feedback.Set(feedback)
				settings.loadStorage()
			}
		})
		return err
	}, nil)
}

func (p *storagePreview) selection(source, period string) (ids, names []string) {
	for _, r := range p.groups[source] {
		if !r.selected.Peek() || r.sizes[period] == 0 {
			continue
		}
		name := r.title
		if source != "" && (r.cards != 1 || r.feed != "") {
			name += " (" + r.note() + ")"
		}
		names = append(names, name)
		if source != "" {
			ids = append(ids, r.id)
			continue
		}
		for _, stream := range p.groups[r.id] {
			if stream.sizes[period] > 0 {
				ids = append(ids, stream.id)
			}
		}
	}
	return
}

func (row storageRow) note() string {
	status := settingsText("storageLinked")
	if row.cards == 0 {
		status = settingsText("storageUnlinked")
	} else if row.cards > 1 {
		status = locales.StorageShared(fmt.Sprint(row.cards))
	}
	if row.feed != "" {
		return row.feed + " · " + status
	}
	return status
}
