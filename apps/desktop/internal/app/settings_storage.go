package app

import (
	"context"
	"fmt"
	"sort"
	"strings"

	"github.com/egoist/mygo"
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
	"newsnext/desktop/internal/app/locales"
)

type storageRetention struct {
	History string `json:"history"`
	Read    string `json:"read"`
}

type storageUsage struct {
	Free      int64            `json:"free"`
	Sidecars  int64            `json:"sidecars"`
	History   int64            `json:"history"`
	Cache     int64            `json:"cache"`
	Workspace int64            `json:"workspace"`
	Retention storageRetention `json:"retention"`
}

type storagePreview struct {
	History  map[string]int64            `json:"history"`
	Read     map[string]int64            `json:"read"`
	Requests int64                       `json:"requests"`
	Sources  map[string]map[string]int64 `json:"sources"`
}

type storageItem struct {
	category, label, help string
	color                 s.Color
	selected              *ui.Signal[bool]
}

type storageSettings struct {
	mode                        *ui.Signal[string]
	usage                       *ui.Signal[storageUsage]
	preview                     *ui.Signal[*storagePreview]
	period, feedback            *ui.Signal[string]
	loading, cleaning, expanded *ui.Signal[bool]
	cancel                      context.CancelFunc
	items                       []storageItem
}

func newStorageSettings() storageSettings {
	return storageSettings{
		mode:     ui.NewSignal("usage"),
		usage:    ui.NewSignal(storageUsage{}),
		preview:  ui.NewSignal[*storagePreview](nil),
		period:   ui.NewSignal("30"),
		feedback: ui.NewSignal(""),
		loading:  ui.NewSignal(false),
		cleaning: ui.NewSignal(false),
		expanded: ui.NewSignal(false),
		items: []storageItem{
			{"history", "storageHistoryOption", "storageHistoryHelp", s.Hex("#4285ea"), ui.NewSignal(true)},
			{"requests", "storageRequestsOption", "storageRequestsHelp", s.Hex("#18ac91"), ui.NewSignal(true)},
			{"read", "storageReadOption", "storageReadHelp", s.Hex("#e59a43"), ui.NewSignal(false)},
		},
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
	if settings.ctx == nil || settings.ctx.Err() != nil || settings.rpc.Peek().backend == "" || settings.tab.Peek() != settingsTabIndex("data") {
		return
	}
	settings.cancelStorageLoad()
	st := &settings.storage
	ctx, cancel := context.WithCancel(settings.ctx)
	st.cancel = cancel
	rpc := settings.rpc.Peek()
	st.loading.Set(true)
	go func() {
		var usage storageUsage
		var preview storagePreview
		err := rpc.call(ctx, "app.storageUsage", settingsObject{}, &usage)
		if err == nil {
			settingsMain(func() {
				if ctx.Err() == nil && settings.app.settings == settings {
					st.usage.Set(usage)
				}
			})
			err = rpc.call(ctx, "app.storagePreview", settingsObject{}, &preview)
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
			st.preview.Set(&preview)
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

func (p *storagePreview) count(category, period string) int64 {
	if p == nil {
		return 0
	}
	switch category {
	case "history":
		return p.History[period]
	case "read":
		return p.Read[period]
	case "requests":
		return p.Requests
	default:
		return 0
	}
}

func (st *storageSettings) count(category string) int64 {
	return st.preview.Get().count(category, st.period.Get())
}

func (st *storageSettings) total() int64 {
	var sum int64
	for _, item := range st.items {
		if item.selected.Get() {
			sum += st.count(item.category)
		}
	}
	return sum
}

func (settings *nativeSettings) storageSelection() {
	st := &settings.storage
	ui.Row().Style(s.Width(s.Fill), s.Align(s.Center)).Children(func() {
		settingsLabel(settingsText("storageRange")).Style(s.Grow(1))
		// The segmented control measures its labels once at mount.
		ui.DynamicOn(func() string { return settingsText("storage7") }, func(_ string) {
			settingsSegments("storagePeriod", []string{"7", "30", "90", "all"}, []string{settingsText("storage7"), settingsText("storage30"), settingsText("storage90"), settingsText("storageAll")}, st.period.Get, func(v string) {
				st.period.Set(v)
				st.feedback.Set("")
			})
		})
	})
	ui.Button(func() string {
		if st.cleaning.Get() {
			return settingsText("storageWorking")
		}
		if st.loading.Get() {
			return settingsText("storagePreview")
		}
		if count := st.total(); count > 0 {
			return locales.StorageSelected(fmt.Sprint(count))
		}
		for _, item := range st.items {
			if item.selected.Get() {
				return settingsText("storageEmpty")
			}
		}
		return settingsText("storageChoose")
	}).Style(s.Width(s.Fill), s.Height(34), s.Radius(10), s.FontSize(settingsTextSize(13)), s.FontWeight(500), s.Background(s.Palette.Accent), s.TextColor(s.Palette.AccentText), s.BorderWidth(0)).Disabled(func() bool { return st.loading.Get() || st.total() == 0 }).OnClick(func() { settings.cleanStorage("") })
	ui.Text(settingsText("storageExplain")).Style(s.Width(s.Fill), s.FontSize(settingsTextSize(12)), s.TextColor(settingsInk(settingsInkTextMuted)))
}

func (settings *nativeSettings) storageView() {
	st := &settings.storage
	settingsHeading("storageUsage")
	settingsGroup(func() {
		ui.Column().Style(s.Width(s.Fill), s.Padding(12), s.Gap(12)).Children(func() {
			ui.Row().Style(s.Width(s.Fill), s.Align(s.Center)).Children(func() {
				ui.DynamicOn(func() string { return settingsText("storageTotal") }, func(_ string) {
					settingsSegments("storageMode", []string{"usage", "manage"}, []string{settingsText("storageTotal"), settingsText("storageManage")}, st.mode.Get, func(mode string) {
						st.feedback.Set("")
						st.mode.Set(mode)
					})
				})
				ui.Box().Style(s.Grow(1))
				settingsAction(settingsText("storageRefresh")).Disabled(st.loading).OnClick(func() {
					settings.error.Set("")
					st.feedback.Set("")
					settings.loadStorage()
				})
			})
			ui.DynamicOn(st.mode.Get, func(mode string) {
				manage := mode == "manage"
				st.chart(manage)
				if manage {
					settings.storageSelection()
					return
				}
				ui.Row().Style(s.Width(s.Fill), s.Gap(10), s.Align(s.Center)).Children(func() {
					ui.Text(settingsText("storageFreeHelp")).Style(s.Grow(1), s.MinWidth(0), s.FontSize(settingsTextSize(12)), s.TextColor(settingsInk(settingsInkTextMuted)))
					settingsAction(func() string {
						if st.cleaning.Get() {
							return settingsText("storageWorking")
						}
						return settingsText("storageReclaim")
					}).Disabled(func() bool { return st.usage.Get().Free == 0 }).OnClick(settings.compactStorage)
				})
			})
			ui.Show(func() bool { return st.feedback.Get() != "" }, func() {
				settingsLabel(func() string { return settingsText(st.feedback.Get()) }).Role(ui.RoleStatus)
			})
		})
	})
	settingsHeading("storageAuto")
	settingsGroup(func() {
		for _, item := range st.items {
			if item.category == "requests" {
				continue
			}
			settingsRow(item.label, "storageAutoHelp", func() {
				settingsPicker(item.label, func() string {
					r := st.usage.Get().Retention
					value := r.History
					if item.category == "read" {
						value = r.Read
					}
					if value == "" {
						return "forever"
					}
					return value
				}, func() []settingsChoice {
					choices := []settingsChoice{{value: "forever", label: settingsText("storageForever")}}
					for _, v := range []string{"90", "30", "7"} {
						choices = append(choices, settingsChoice{value: v, label: locales.StorageDays(v)})
					}
					return choices
				}, func(value string) { settings.changeRetention(item, value) })
			})
		}
	})
	ui.Show(func() bool { return st.mode.Get() == "manage" }, settings.storageSources)
}

func (settings *nativeSettings) storageSources() {
	st := &settings.storage
	ui.DynamicOn(st.preview.Get, func(p *storagePreview) {
		if p == nil || len(p.Sources) == 0 {
			return
		}
		ids := make([]string, 0, len(p.Sources))
		for id := range p.Sources {
			ids = append(ids, id)
		}
		sort.Slice(ids, func(i, j int) bool {
			a, b := p.Sources[ids[i]]["all"], p.Sources[ids[j]]["all"]
			if a == b {
				return ids[i] < ids[j]
			}
			return a > b
		})
		settingsHeading("storageSources")
		settingsGroup(func() {
			ui.DynamicOn(st.expanded.Get, func(expanded bool) {
				for i, id := range ids {
					if !expanded && i >= 5 {
						break
					}
					ui.Row().Style(s.Width(s.Fill), s.Height(44), s.Padding(0, 12), s.Gap(12), s.Align(s.Center)).Children(func() {
						settingsLabel(id).Style(s.Grow(1), s.MinWidth(0), s.SingleLine(true))
						settingsLabel(locales.StorageRecords(fmt.Sprint(p.Sources[id]["all"]))).Style(s.TextColor(settingsInk(settingsInkTextMuted)))
						settingsAction(func() string {
							count := p.Sources[id][st.period.Get()]
							if count == 0 {
								return settingsText("storageEmpty")
							}
							return locales.StorageSelected(fmt.Sprint(count))
						}).Disabled(func() bool { return st.loading.Get() || p.Sources[id][st.period.Get()] == 0 }).OnClick(func() { settings.cleanStorage(id) })
					})
				}
				if len(ids) > 5 {
					ui.Row().Style(s.Padding(8, 12)).Children(func() {
						label := "storageMore"
						if expanded {
							label = "storageLess"
						}
						settingsAction(settingsText(label)).OnClick(func() { st.expanded.Set(!expanded) })
					})
				}
			})
		})
	})
}

func (settings *nativeSettings) changeRetention(item storageItem, days string) {
	parent := settings.app.settingsWindow
	var result storageRetention
	applied := false
	settings.run(func(ctx context.Context, rpc nativeRPC) error {
		if days != "forever" {
			response, err := mygo.Dialog.Message(mygo.MessageOptions{Parent: parent, Type: mygo.MessageWarning, Title: settingsText("storageConfirmAuto"), Message: settingsText(item.label) + " · " + locales.StorageDays(days) + "\n" + settingsText(item.help) + "\n" + settingsText("storageWarning"), Buttons: []string{settingsText("cancel"), settingsText("storageEnable")}, DefaultButton: 0, CancelButton: 0, DestructiveButtons: []int{1}})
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

func (settings *nativeSettings) cleanStorage(source string) {
	st := &settings.storage
	parent := settings.app.settingsWindow
	period := st.period.Peek()
	var requests []settingsObject
	var lines []string
	for _, item := range st.items {
		if source != "" {
			if item.category != "history" {
				continue
			}
		} else if !item.selected.Peek() || st.preview.Peek().count(item.category, period) == 0 {
			continue
		}
		title := settingsText(item.label)
		request := settingsObject{"category": item.category, "olderThan": period}
		if source != "" {
			request["sourceId"] = source
			title += " · " + source
		}
		if item.category == "requests" {
			request["olderThan"] = "all"
		} else if period == "all" {
			title += " · " + settingsText("storageAll")
		} else {
			title += " · " + settingsText("storage"+period)
		}
		lines = append(lines, title+"\n"+settingsText(item.help))
		requests = append(requests, request)
	}
	if len(requests) == 0 {
		return
	}
	settings.runStorageAction(mygo.MessageOptions{
		Parent: parent, Type: mygo.MessageWarning, Title: settingsText("storageCategory"),
		Message: strings.Join(lines, "\n\n") + "\n\n" + settingsText("storageWarning"),
		Buttons: []string{settingsText("cancel"), settingsText("storageConfirm")}, DestructiveButtons: []int{1},
	}, func(ctx context.Context, rpc nativeRPC) (string, error) {
		var removed int64
		compacted := true
		for _, request := range requests {
			var result struct {
				Removed   int64 `json:"removed"`
				Compacted bool  `json:"compacted"`
			}
			if err := rpc.call(ctx, "app.cleanStorage", request, &result); err != nil {
				return "", fmt.Errorf("%s %w", settingsText("storageFailed"), err)
			}
			removed += result.Removed
			compacted = compacted && result.Compacted
		}
		if !compacted {
			return "storagePartial", nil
		}
		if removed == 0 {
			return "storageEmpty", nil
		}
		return "storageDone", nil
	})
}

func (settings *nativeSettings) compactStorage() {
	settings.runStorageAction(mygo.MessageOptions{
		Parent: settings.app.settingsWindow, Title: settingsText("storageFree"), Message: settingsText("storageReclaimHelp"),
		Buttons: []string{settingsText("cancel"), settingsText("storageReclaimConfirm")},
	}, func(ctx context.Context, rpc nativeRPC) (string, error) {
		var result struct {
			Compacted bool `json:"compacted"`
		}
		if err := rpc.call(ctx, "app.compactStorage", settingsObject{}, &result); err != nil {
			return "", err
		}
		if !result.Compacted {
			return "storageCompactBusy", nil
		}
		return "storageCompactDone", nil
	})
}

// A failed action may already have committed a deletion. Refresh on both outcomes.
func (settings *nativeSettings) runStorageAction(dialog mygo.MessageOptions, action func(context.Context, nativeRPC) (string, error)) {
	st := &settings.storage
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
		feedback, err := action(ctx, rpc)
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
