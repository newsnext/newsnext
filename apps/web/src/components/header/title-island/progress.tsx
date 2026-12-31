import type { Color } from "@newsnext/shared/theme"
import type { HeaderProgressState } from "../use-header-progress"
import { PhArrowFatUp } from "@newsnext/ui/components/icons"
import { ThemeIcon } from "@newsnext/ui/components/theme-icon"
import { GoToTopWordmark, NewsNowWordmarkLogo, WordmarkLogo } from "@newsnext/ui/components/wordmark-logo"
import { animateElement } from "@newsnext/ui/lib/animate"
import { createEffect, createSignal, onSettled } from "solid-js"

type RingProps = Pick<HeaderProgressState, "opacity" | "scrollYProgress"> & {
  themeColor: Color
  reconnecting?: boolean
}

// Approximate the glow with concentric strokes. A live blur compiles a new
// filter pipeline the first time the progress ring becomes visible on Metal.
const glowStrokes = [[20, 0.025], [15, 0.055], [11, 0.085], [7, 0.1], [3, 0.065]] as const
const outlineStroke = [[1, 1]] as const

// Start on the top edge and travel clockwise. Both the Canvas dash and the
// reconnecting SVG use this outline, including while the island changes size.
function ringPath(width: number, height: number) {
  const radius = Math.min(20, (width - 1) / 2, (height - 1) / 2)
  const edge = radius + 0.5
  const arc = `A${radius} ${radius} 0 0 1`
  const d = [
    `M${edge} 0.5 H${width - edge} ${arc} ${width - 0.5} ${edge}`,
    `V${height - edge} ${arc} ${width - edge} ${height - 0.5}`,
    `H${edge} ${arc} 0.5 ${height - edge}`,
    `V${edge} ${arc} ${edge} 0.5 Z`,
  ].join(" ")
  const length = 2 * (width + height - 2 - 4 * radius) + 2 * Math.PI * radius
  return { width, height, d, length, curve: new Path2D(d) }
}

function ProgressRing(props: RingProps & { glow?: boolean }) {
  let canvas!: HTMLCanvasElement
  const strokes = props.glow ? glowStrokes : outlineStroke
  const padding = strokes[0][0] / 2
  const size = `calc(100% + ${2 * padding}px)`
  const [outline, setOutline] = createSignal<ReturnType<typeof ringPath>>()
  onSettled(() => {
    const container = canvas.parentElement
    if (!container) return
    // Observe the shell even when the scroll canvas is hidden during reconnect.
    const resize = new ResizeObserver(([entry]) => {
      if (!entry) return
      const { width, height } = entry.contentRect
      if (width <= 1 || height <= 1) return
      setOutline(ringPath(width, height))
    })
    // Moving between displays can change pixel density without a CSS resize.
    let resolution: MediaQueryList
    const observeSize = () => {
      resize.observe(container)
      resolution = window.matchMedia(`(resolution: ${devicePixelRatio}dppx)`)
      resolution.addEventListener("change", changeResolution, { once: true })
    }
    function changeResolution() {
      resize.disconnect()
      observeSize()
    }
    observeSize()
    return () => {
      resolution.removeEventListener("change", changeResolution)
      resize.disconnect()
    }
  })
  createEffect(() => [outline(), props.opacity, props.scrollYProgress, props.reconnecting, props.themeColor] as const, ([path, opacity, progress, reconnecting]) => {
    if (!path || reconnecting) return
    const context = canvas.getContext("2d")
    if (!context) return
    const width = path.width + 2 * padding
    const height = path.height + 2 * padding
    const color = getComputedStyle(canvas).color
    canvas.width = Math.round(width * devicePixelRatio)
    canvas.height = Math.round(height * devicePixelRatio)
    context.scale(canvas.width / width, canvas.height / height)
    context.translate(padding, padding)
    context.strokeStyle = color
    context.lineCap = "round"
    context.setLineDash([path.length])

    // Only the dash offset and opacity change on scroll. Keep the SVG out of
    // the scroll loop so its inherited stroke styles never need recalculating.
    const draw = () => {
      const value = progress.get()
      const alpha = opacity.get()
      context.clearRect(-padding, -padding, width, height)
      if (value <= 0 || alpha <= 0) return
      context.lineDashOffset = (1 - value) * path.length
      for (const [strokeWidth, strength] of strokes) {
        context.lineWidth = strokeWidth
        context.globalAlpha = alpha * strength
        context.stroke(path.curve)
      }
    }
    draw()
    const stopOpacity = opacity.on("change", draw)
    const stopProgress = progress.on("change", draw)
    return () => {
      stopOpacity()
      stopProgress()
    }
  })
  return (
    <>
      <canvas
        ref={canvas}
        hidden={props.reconnecting}
        class="pointer-events-none absolute text-theme-400 will-change-transform"
        style={{ inset: `-${padding}px`, width: size, height: size }}
        aria-hidden="true"
      />
      {props.reconnecting && (
        <svg class="island-progress-svg pointer-events-none absolute inset-0 size-full overflow-visible" aria-hidden="true">
          <g
            stroke-dasharray="0.2 0.8"
            fill="none"
            stroke="currentColor"
            stroke-linecap="round"
            opacity={props.glow ? 0.35 : 0.8}
            class="text-theme-400 island-reconnecting"
          >
            {strokes.map(([width, opacity]) => (
              <path d={outline()?.d} pathLength="1" stroke-width={width} stroke-opacity={opacity} />
            ))}
          </g>
        </svg>
      )}
    </>
  )
}
function TitleLabel(props: { visible: boolean, children?: import("@solidjs/web").JSX.Element }) {
  let element: HTMLDivElement | undefined
  let animation: Animation | undefined
  createEffect(() => props.visible, (visible, previous) => {
    if (!element)
      return
    const style = getComputedStyle(element)
    const from = { opacity: style.opacity, transform: style.transform }
    animation?.cancel()
    const to = { opacity: visible ? "1" : "0", transform: visible ? "translateY(0px)" : "translateY(-6px)" }
    Object.assign(element.style, to)
    if (previous !== undefined)
      animation = animateElement(element, [from, { opacity: 0, transform: visible ? "translateY(6px)" : "translateY(-6px)", offset: 0.5 }, to], { duration: 320, easing: "cubic-bezier(.4,0,.2,1)" })
  })
  onSettled(() => () => animation?.cancel())
  return (
    <div
      ref={(node) => {
        element = node
      }}
      aria-hidden={props.visible ? "false" : "true"}
      class="absolute flex max-w-full items-center gap-2"
    >
      {props.children}
    </div>
  )
}
export function TitleIslandProgress(props: HeaderProgressState & {
  themeColor: Color
  reconnecting?: boolean
  reconnectingLabel?: string
}) {
  return (
    <div
      class="relative flex size-full items-center justify-center gap-2"
      onClick={(event) => {
        if (!props.isAtTop)
          props.handleScrollToTop(event)
      }}
    >
      <ProgressRing themeColor={props.themeColor} reconnecting={!!props.reconnecting} opacity={props.opacity} scrollYProgress={props.scrollYProgress} />
      <TitleLabel visible={props.isAtTop && !props.reconnecting}>
        <ThemeIcon class="size-5" color={props.themeColor} />
        {props.isNextLayer ? <WordmarkLogo class="island-progress-svg h-auto w-[4.5em] shrink-0 text-xl" /> : <NewsNowWordmarkLogo class="island-progress-svg h-auto w-[4.5em] shrink-0 text-xl" />}
      </TitleLabel>
      <TitleLabel visible={!props.isAtTop && !props.reconnecting}>
        <PhArrowFatUp class="size-5 text-theme-400" />
        <GoToTopWordmark class="island-progress-svg h-auto w-[4.5em] shrink-0 translate-y-[0.08em] text-xl" />
      </TitleLabel>
      <TitleLabel visible={!!props.reconnecting}>
        <ThemeIcon class="size-5 shrink-0" color={props.themeColor} />
        <span role="status" class="truncate text-sm font-semibold">{props.reconnectingLabel}</span>
      </TitleLabel>
    </div>
  )
}
export function TitleIslandProgressGlow(props: RingProps) {
  return <ProgressRing {...props} glow />
}
