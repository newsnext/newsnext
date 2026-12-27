import type { Color } from "@newsnext/shared/theme"
import type { LocalWidgetManifest } from "@/components/next-layer/catalog/widget-manifest"
import type { PreviewQuery } from "@/components/next-layer/live-widget-card"
import type { ThemeMode } from "@/lib/appearance/theme"
import { Button, buttonClassName } from "@newsnext/ui/components/button"
import { RadioGroup, RadioGroupItem } from "@newsnext/ui/components/radio-group"
import { Select, SelectContent, SelectTrigger, SelectValue } from "@newsnext/ui/components/select"
import { Textarea } from "@newsnext/ui/components/textarea"
import { ThemeSelector } from "@newsnext/ui/components/theme-selector"
import { overlayScrollbarsRef } from "@newsnext/ui/hooks/use-overlay-scrollbars"
import { cn } from "@newsnext/ui/lib/utils"
import { getRouteApi } from "@tanstack/solid-router"
import { createEffect, createMemo, createSignal, For, onSettled, Show, untrack } from "solid-js"
import { PhArrowCounterClockwiseDuotone, PhCaretDown, PhMonitor, PhMoon, PhRepeat, PhSun } from "@/components/icons/ph"
import { useWidgetDefinitions } from "@/components/next-layer/catalog/use-widget-definitions"
import { getWidgetSlotFrame } from "@/components/next-layer/grid/widget-layout"
import { LiveWidgetCard } from "@/components/next-layer/live-widget-card"
import { useI18n } from "@/hooks/use-i18n"
import { handleThemeModeSwitch } from "@/lib/appearance/theme"
import { boards } from "@/store/board"
import { recentBoardId, persistedSettings, themeMode } from "@/store/settings"
import { PreviewCanvas } from "./widget-preview-canvas"

const route = getRouteApi("/widget-preview/$widgetId")
const modes = ["previewLive", "previewLoading", "previewEmpty", "previewError", "previewExample"] as const
type Mode = typeof modes[number]

export function WidgetPreview() {
  const params = route.useParams()
  const navigate = route.useNavigate()
  const catalog = useWidgetDefinitions()
  const i18n = useI18n()
  const selected = createMemo(() => catalog.widgets.filter(widget => widget.id === params().widgetId))
  const choices = createMemo(() => catalog.widgets.map(widget => ({
    value: widget.id,
    textValue: widget.title,
    label: (
      <span class="grid min-w-0 gap-1">
        <span class="truncate font-medium">{widget.title}</span>
        <span class="truncate font-mono text-xs text-muted-foreground">{widget.id}</span>
      </span>
    ),
  })))
  return (
    <main class="flex h-dvh flex-col bg-white text-sm text-foreground select-none dark:bg-neutral-900">
      <header class="flex h-16 shrink-0 items-center gap-2 border-b border-border/60 px-4 sm:gap-4 sm:px-6">
        <img class="size-8 shrink-0" src={`/icon/${persistedSettings().appearance.appIconColor}.svg`} alt="" />
        <h1 class="hidden shrink-0 text-base font-semibold sm:block">{i18n.t("previewTitle")}</h1>
        <span class="hidden text-lg text-muted-foreground/50 sm:block">/</span>
        <Select
          options={choices()}
          value={params().widgetId}
          alignItemWithTrigger={false}
          onValueChange={widgetId => void navigate({ to: "/widget-preview/$widgetId", params: { widgetId } })}
        >
          <SelectTrigger class="max-w-80 bg-transparent px-2" aria-label={i18n.t("previewChoose")} title={params().widgetId}>
            <SelectValue class="min-w-0"><code class="truncate font-medium">{params().widgetId}</code></SelectValue>
          </SelectTrigger>
          <SelectContent class="w-64" />
        </Select>
        <div class="ml-auto flex shrink-0 items-center gap-4">
          {catalog.connected && (
            <span class="hidden items-center gap-2 text-xs text-muted-foreground md:flex" title={i18n.t("previewHint")}>
              <span class="size-2 rounded-full bg-emerald-500" />
              {i18n.t("previewAutoReload")}
            </span>
          )}
          <a
            class={buttonClassName({ variant: "secondary", size: "sm", class: "gap-2 text-xs" })}
            href="/widgets/newsnext.d.ts"
            download="newsnext.d.ts"
            aria-label={i18n.t("previewTypes")}
            title={i18n.t("previewTypes")}
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" class="size-4" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5" />
            </svg>
            <span class="hidden sm:inline">{i18n.t("previewTypes")}</span>
          </a>
        </div>
      </header>
      {catalog.error && <p class="p-4 text-center text-destructive" role="alert">{catalog.error}</p>}
      {!selected().length && !catalog.isLoading && !catalog.error && <p class="m-auto text-muted-foreground">{i18n.t("noWidgetsFound")}</p>}
      <For each={selected()} keyed={item => item.id}>
        {widget => <Workbench widget={widget()} />}
      </For>
    </main>
  )
}

const segments = "flex gap-1 curve-popup bg-muted p-1"
const segment = "h-8 flex-1 gap-1 curve-option px-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground data-checked:bg-white data-checked:text-foreground data-checked:shadow-sm dark:data-checked:bg-neutral-700"

function SpanControl(props: { label: string, options: number[], initial: number, value: number, onChange: (value: number) => void }) {
  // Keep a larger manifest size selectable after trying a standard footprint.
  const choices = createMemo(() => props.options.includes(props.initial) ? props.options : [...props.options, props.initial])
  return (
    <div class="grid grid-cols-[4rem_1fr] items-center gap-2">
      <span class="text-muted-foreground">{props.label}</span>
      <RadioGroup variant="icon" class={segments} aria-label={props.label} value={String(props.value)} onValueChange={value => props.onChange(Number(value))}>
        <For each={choices()} keyed={value => value}>
          {value => <RadioGroupItem value={String(value())} class={segment}>{value()}</RadioGroupItem>}
        </For>
      </RadioGroup>
    </div>
  )
}

function Workbench(props: { widget: LocalWidgetManifest }) {
  const i18n = useI18n()
  const [width, setWidth] = createSignal<number>()
  const [height, setHeight] = createSignal<number>()
  const layout = createMemo(() => ({ width: width() ?? props.widget.width, height: height() ?? props.widget.height }))
  const size = createMemo(() => getWidgetSlotFrame({ w: layout().width, h: layout().height }))
  const [color, setColor] = createSignal<Color>()
  const [scheme, setScheme] = createSignal<ThemeMode>("system")
  createEffect(scheme, mode => handleThemeModeSwitch(mode))
  // Update this page and its sandbox together without editing user settings.
  onSettled(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)")
    const sync = () => handleThemeModeSwitch(scheme())
    media.addEventListener("change", sync)
    return () => {
      media.removeEventListener("change", sync)
      handleThemeModeSwitch(themeMode())
    }
  })
  const [boardId, setBoardId] = createSignal(untrack(recentBoardId))
  const board = createMemo(() => boards().find(item => item.id === boardId()) ?? boards()[0])
  const [mode, setMode] = createSignal<Mode>("previewLive")
  const [draft, setDraft] = createSignal<string>()
  const [inspect, setInspect] = createSignal(false)
  const [live, setLive] = createSignal<PreviewQuery>()
  const [time, setTime] = createSignal<{ revision: string, load: string, render: string }>()
  const timing = () => {
    const value = time()
    return props.widget.url && value?.revision === props.widget.viewRevision ? value : undefined
  }
  const sample = createMemo<PreviewQuery | undefined>(() => {
    const state = mode()
    if (!props.widget.hasData || state === "previewLive") return
    const loading = state === "previewLoading"
    const base = { isLoading: loading, isFetching: loading, refetch: async () => {} }
    try {
      const data = state === "previewExample" ? { data: JSON.parse(draft() ?? "{}"), errors: [], refreshedAt: Date.now() } : undefined
      return { ...base, data, error: state === "previewError" ? new Error(i18n.t("previewError")) : null }
    } catch (error) {
      return { ...base, data: undefined, error: error as Error }
    }
  })
  const preview = {
    get sample() {
      return sample()
    },
    bind(query: PreviewQuery) {
      setLive(query)
    },
    timing(load: number, render: number) {
      setTime({ revision: props.widget.viewRevision, load: load.toFixed(1), render: render.toFixed(1) })
    },
  }
  const slot = { current: null as HTMLDivElement | null }
  const [zoom, setZoom] = createSignal<number>()
  const json = () => JSON.stringify(live()?.data?.data ?? {}, null, 2)
  const theme = () => color() ?? props.widget.color
  function reset() {
    setWidth(undefined)
    setHeight(undefined)
    setColor(undefined)
    setScheme("system")
    setMode("previewLive")
    setDraft(undefined)
    setInspect(false)
    setZoom(undefined)
    setBoardId(recentBoardId())
  }
  function changeMode(next: Mode) {
    if (next === "previewExample") {
      if (draft() === undefined) setDraft(json())
      setInspect(true)
    }
    setMode(next)
  }
  return (
    <div class={cn("min-h-0 flex-1 overflow-auto md:grid md:grid-cols-[minmax(0,1fr)_20rem] md:overflow-hidden", theme())}>
      <PreviewCanvas
        width={size().width}
        height={size().height}
        zoom={zoom()}
        onZoom={setZoom}
      >
        <div
          ref={(element) => {
            slot.current = element
          }}
          class="h-full w-full curve-shell bg-background"
        >
          <LiveWidgetCard
            widget={props.widget}
            active
            cards={board()?.nowLayer.liveCards ?? []}
            patch={{ metadata: { color: theme() } }}
            layout={layout()}
            visibilityRef={slot}
            preview={preview}
          />
        </div>
      </PreviewCanvas>
      <aside class="min-h-0 border-t border-border/60 md:overflow-y-auto md:border-t-0 md:border-l" ref={overlayScrollbarsRef()} aria-label={i18n.t("previewInspector")}>
        <div class="mx-auto max-w-xl divide-y divide-border/50 px-5">
          <div class="sticky top-0 z-10 flex items-center justify-between bg-white py-3 dark:bg-neutral-900">
            <h2 class="font-semibold">{i18n.t("previewInspector")}</h2>
            <Button variant="ghost" size="sm" class="-mr-2 gap-1 px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground" onClick={reset}>
              <PhArrowCounterClockwiseDuotone class="size-4" />
              {i18n.t("reset")}
            </Button>
          </div>
          <section class="grid min-w-0 gap-3 py-4">
            <div class="flex items-center justify-between gap-2">
              <h3 class="font-medium">{i18n.t("previewSize")}</h3>
              <output class="font-mono text-xs text-muted-foreground">{`${size().width} × ${size().height} px`}</output>
            </div>
            <SpanControl label={i18n.t("previewColumns")} options={[2, 3, 4]} initial={props.widget.width} value={layout().width} onChange={setWidth} />
            <SpanControl label={i18n.t("previewRows")} options={[1, 2, 3, 4]} initial={props.widget.height} value={layout().height} onChange={setHeight} />
          </section>
          <section class="grid min-w-0 gap-3 py-4">
            <h3 class="font-medium">{i18n.t("appearance")}</h3>
            <RadioGroup<ThemeMode> variant="icon" class={segments} aria-label={i18n.t("appearance")} value={scheme()} onValueChange={setScheme}>
              <RadioGroupItem class={segment} value="system">
                <PhMonitor class="size-4" />
                {i18n.t("system")}
              </RadioGroupItem>
              <RadioGroupItem class={segment} value="light">
                <PhSun class="size-4" />
                {i18n.t("light")}
              </RadioGroupItem>
              <RadioGroupItem class={segment} value="dark">
                <PhMoon class="size-4" />
                {i18n.t("dark")}
              </RadioGroupItem>
            </RadioGroup>
            <h3 class="mt-2 font-medium">{i18n.t("themeColor")}</h3>
            <div class="h-20">
              <ThemeSelector value={theme()} onValueChange={setColor} />
            </div>
          </section>
          {(props.widget.usesBoard || props.widget.hasData) && (
            <section class="grid min-w-0 grid-cols-[minmax(4rem,max-content)_minmax(0,1fr)] items-center gap-x-2 gap-y-3 py-4">
              {props.widget.usesBoard && (
                <>
                  <h3 class="font-medium">{i18n.t("boards")}</h3>
                  <div class="min-w-0">
                    <Select options={boards().map(item => ({ value: item.id, label: item.name }))} value={board()?.id} onValueChange={setBoardId}>
                      <SelectTrigger class="w-full" aria-label={i18n.t("boards")} title={board()?.name}>
                        <SelectValue class="min-w-0"><span class="truncate">{board()?.name}</span></SelectValue>
                      </SelectTrigger>
                      <SelectContent />
                    </Select>
                  </div>
                </>
              )}
              {props.widget.hasData && (
                <>
                  <h3 class="font-medium">{i18n.t("previewData")}</h3>
                  <div class="flex min-w-0 gap-2">
                    <Select<Mode> options={modes.map(value => ({ value, label: i18n.t(value) }))} value={mode()} onValueChange={changeMode}>
                      <SelectTrigger class="min-w-0 flex-1" aria-label={i18n.t("previewData")}><SelectValue class="min-w-0 truncate" /></SelectTrigger>
                      <SelectContent />
                    </Select>
                    {!sample() && (
                      <Button
                        variant="secondary"
                        size="icon"
                        shape="row"
                        disabled={live()?.isFetching}
                        aria-label={i18n.t("refresh")}
                        title={i18n.t("refresh")}
                        onClick={() => void live()?.refetch()}
                      >
                        <PhRepeat class="size-4" />
                      </Button>
                    )}
                  </div>
                  <details
                    class="group col-span-full min-w-0 scroll-mb-4"
                    open={inspect()}
                    onToggle={(event) => {
                      const panel = event.currentTarget
                      setInspect(panel.open)
                      if (panel.open) requestAnimationFrame(() => panel.scrollIntoView({ block: "nearest" }))
                    }}
                  >
                    <summary class="flex h-8 items-center gap-2 text-xs font-medium text-muted-foreground hover:text-foreground">
                      <PhCaretDown class="size-3 -rotate-90 group-open:rotate-0" />
                      JSON
                    </summary>
                    {inspect() && (mode() === "previewExample"
                      ? (
                          <>
                            {sample()?.error && <p id="preview-json-error" role="alert" class="mb-2 text-xs wrap-anywhere text-destructive">{sample()?.error?.message}</p>}
                            <Textarea
                              class="h-64 px-3 font-mono text-xs select-text md:text-xs"
                              aria-label={i18n.t("previewExample")}
                              defaultValue={untrack(draft) ?? ""}
                              spellcheck={false}
                              aria-describedby={sample()?.error ? "preview-json-error" : undefined}
                              aria-invalid={sample()?.error ? "true" : "false"}
                              onInput={event => setDraft(event.currentTarget.value)}
                            />
                          </>
                        )
                      : <pre ref={overlayScrollbarsRef()} class="max-h-64 overflow-auto curve-row bg-muted p-3 font-mono text-xs select-text">{sample() ? "null" : json()}</pre>)}
                  </details>
                </>
              )}
            </section>
          )}
          <Show when={timing()} keyed>
            {measurement => (
              <dl class="grid grid-cols-2 divide-x divide-border/50 py-4 tabular-nums">
                <div class="grid gap-1">
                  <dt class="text-xs text-muted-foreground">{i18n.t("previewLoadTime")}</dt>
                  <dd class="font-medium">{`${measurement.load} ms`}</dd>
                </div>
                <div class="grid gap-1 pl-5">
                  <dt class="text-xs text-muted-foreground">{i18n.t("previewFirstLayout")}</dt>
                  <dd class="font-medium">{`${measurement.render} ms`}</dd>
                </div>
              </dl>
            )}
          </Show>
          <p class="py-4 text-xs leading-relaxed text-muted-foreground md:hidden">{i18n.t("previewHint")}</p>
        </div>
      </aside>
    </div>
  )
}
