import type { Color } from "@newsnext/shared/theme"
import type { HeaderProgressState } from "../use-header-progress"
import { ThemeIcon } from "@newsnext/ui/components/theme-icon"
import { GoToTopWordmark, NewsNowWordmarkLogo, WordmarkLogo } from "@newsnext/ui/components/wordmark-logo"
import { animateElement } from "@newsnext/ui/lib/animate"
import { createEffect, onSettled } from "solid-js"
import { PhArrowFatUp } from "../../icons/ph"

type RingProps = Pick<HeaderProgressState, "opacity" | "scrollYProgress"> & {
  reconnecting?: boolean
}

function ProgressRing(props: RingProps & { glow?: boolean }) {
  let rect: SVGRectElement | undefined
  createEffect(() => [props.opacity, props.scrollYProgress, props.reconnecting] as const, ([opacity, progress, reconnecting]) => {
    if (reconnecting && rect) {
      rect.style.opacity = props.glow ? "0.35" : "0.8"
      rect.setAttribute("stroke-dashoffset", "0")
      return
    }
    const updateOpacity = (value: number) => {
      if (rect)
        rect.style.opacity = String(value)
    }
    const updateProgress = (value: number) => rect?.setAttribute("stroke-dashoffset", String(1 - value))
    updateOpacity(opacity.get())
    updateProgress(progress.get())
    const stopOpacity = opacity.on("change", updateOpacity)
    const stopProgress = progress.on("change", updateProgress)
    return () => {
      stopOpacity()
      stopProgress()
    }
  })
  return (
    <svg class="pointer-events-none absolute inset-0 size-full overflow-visible" aria-hidden="true">
      <rect
        ref={(node) => {
          rect = node
        }}
        x="0.5"
        y="0.5"
        style={{ width: "calc(100% - 1px)", height: "calc(100% - 1px)", filter: props.glow ? "blur(4px)" : undefined }}
        pathLength="1"
        stroke-dasharray={props.reconnecting ? "0.2 0.8" : "1"}
        stroke-dashoffset="1"
        rx="20"
        ry="20"
        fill="none"
        stroke="currentColor"
        stroke-width={props.glow ? "3" : "1"}
        stroke-linecap="round"
        stroke-linejoin="round"
        class={props.reconnecting ? "text-theme-400 island-reconnecting" : "text-theme-400"}
      />
    </svg>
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
      <ProgressRing reconnecting={!!props.reconnecting} opacity={props.opacity} scrollYProgress={props.scrollYProgress} />
      <TitleLabel visible={props.isAtTop && !props.reconnecting}>
        <ThemeIcon class="size-5" color={props.themeColor} />
        {props.isNextLayer ? <WordmarkLogo class="h-auto w-[4.5em] shrink-0 text-xl" /> : <NewsNowWordmarkLogo class="h-auto w-[4.5em] shrink-0 text-xl" />}
      </TitleLabel>
      <TitleLabel visible={!props.isAtTop && !props.reconnecting}>
        <PhArrowFatUp class="size-5 text-theme-400" />
        <GoToTopWordmark class="h-auto w-[4.5em] shrink-0 translate-y-[0.08em] text-xl" />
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
