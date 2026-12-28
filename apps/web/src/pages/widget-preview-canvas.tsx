import type { ParentProps } from "solid-js"
import { Button } from "@newsnext/ui/components/button"
import { PhCornersOut, PhMinus, PhPlus } from "@newsnext/ui/components/icons"
import { overlayScrollbarsRef } from "@newsnext/ui/hooks/use-overlay-scrollbars"
import { createMemo, createSignal, onSettled } from "solid-js"
import { useI18n } from "@/hooks/use-i18n"

interface CanvasProps {
  width: number
  height: number
  zoom?: number
  onZoom: (value?: number) => void
}

export function PreviewCanvas(props: ParentProps<CanvasProps>) {
  const i18n = useI18n()
  let viewport!: HTMLDivElement
  const [bounds, setBounds] = createSignal({ width: 0, height: 0 })
  onSettled(() => {
    const measure = () => setBounds({ width: viewport.clientWidth, height: viewport.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(viewport)
    return () => observer.disconnect()
  })
  // Scale the outside of the slot. Widgets still measure the Board's exact pixel size.
  const scale = createMemo(() => {
    const { width, height } = bounds()
    if (props.zoom !== undefined) return props.zoom
    return width && height ? Math.min(1, width / props.width, height / props.height) : 1
  })
  const step = (direction: number) => props.onZoom(Math.min(2, Math.max(0.1, (Math.round(scale() * 10) + direction) / 10)))
  const action = "size-8 hover:bg-foreground/8"
  return (
    <section
      aria-label={i18n.t("previewTitle")}
      class="flex h-[clamp(22rem,58dvh,40rem)] min-h-0 min-w-0 flex-col gap-4 bg-background p-4 sm:p-6 md:h-full"
      style={{
        "background-image": "radial-gradient(circle, color-mix(in oklab, var(--foreground) 13%, transparent) 0.75px, transparent 1px)",
        "background-size": "20px 20px",
        "background-position": "center",
      }}
    >
      <div class="relative min-h-0 flex-1" ref={viewport}>
        <div class="absolute inset-0 overflow-auto overscroll-contain" ref={overlayScrollbarsRef()}>
          <div class="grid size-max min-h-full min-w-full place-items-center">
            <div class="overflow-clip" style={{ width: `${props.width * scale()}px`, height: `${props.height * scale()}px` }}>
              <div class="origin-top-left" style={{ width: `${props.width}px`, height: `${props.height}px`, transform: `scale(${scale()})` }}>
                {props.children}
              </div>
            </div>
          </div>
        </div>
      </div>
      <div class="flex items-center gap-1 self-center rounded-full bg-white p-1 shadow-sm ring-1 ring-border/40 dark:bg-neutral-800">
        <Button variant="ghost" size="icon" class={action} aria-label={i18n.t("previewZoomOut")} disabled={scale() <= 0.1} onClick={() => step(-1)}>
          <PhMinus class="size-4" />
        </Button>
        <Button variant="ghost" size="sm" class="w-16 px-1 text-xs tabular-nums hover:bg-foreground/8" title={i18n.t("previewActualSize")} onClick={() => props.onZoom(1)}>
          {Math.round(scale() * 100)}
          %
        </Button>
        <Button variant="ghost" size="icon" class={action} aria-label={i18n.t("previewZoomIn")} disabled={scale() >= 2} onClick={() => step(1)}>
          <PhPlus class="size-4" />
        </Button>
        <span class="mx-1 h-4 w-px bg-border" />
        <Button
          variant="ghost"
          size="sm"
          class="gap-2 text-xs hover:bg-foreground/8 aria-pressed:bg-theme-500/10 aria-pressed:text-theme-700 dark:aria-pressed:text-theme-300"
          aria-pressed={props.zoom === undefined ? "true" : "false"}
          onClick={() => props.onZoom()}
        >
          <PhCornersOut class="size-4" />
          {i18n.t("previewFit")}
        </Button>
      </div>
    </section>
  )
}
