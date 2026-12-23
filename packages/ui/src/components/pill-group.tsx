import type { ComponentProps, JSX } from "@solidjs/web"
import { cn } from "@newsnext/ui/lib/utils"
import { createEffect, omit } from "solid-js"
import { tv } from "tailwind-variants"

const pillIndicatorStyle = tv({
  base: "primary-surface pointer-events-none absolute -z-10 rounded-full bg-primary will-change-transform data-[ready]:duration-300 data-[ready]:ease-out motion-reduce:transition-none",
  variants: {
    orientation: { vertical: "inset-x-1 top-0 data-[ready]:transition-[transform,height]", horizontal: "inset-y-1 left-0 data-[ready]:transition-[transform,width]" },
  },
})
interface PillGroupItemClassNameOptions {
  active?: boolean
  class?: string
}
export const pillGroupClassName = "island-pill relative isolate flex w-fit items-center gap-1 p-1 text-xs leading-[18px] text-inherit"
export function PillGroup(props: ComponentProps<"div"> & {
  indicator?: boolean
}): JSX.Element {
  const rest = omit(props, "children", "class", "indicator")
  return (
    <div data-slot="pill-group" class={cn(pillGroupClassName, props.class)} {...rest}>
      {(props.indicator ?? true) && <PillGroupIndicator />}
      {props.children}
    </div>
  )
}
const itemStyle = tv({ base: "relative z-10 inline-flex min-w-0 cursor-default items-center justify-center h-(--control-compact) rounded-full px-3 text-sm font-medium whitespace-nowrap transition-colors outline-none select-none focus-visible:ring-2 focus-visible:ring-theme-400 disabled:pointer-events-none disabled:opacity-50", variants: { active: { true: "text-primary-foreground", false: "text-muted-foreground hover:text-foreground", auto: "text-muted-foreground hover:text-foreground data-checked:text-primary-foreground data-selected:text-primary-foreground" } } })
export function pillGroupItemClassName(props: PillGroupItemClassNameOptions = {}): string {
  return itemStyle({ active: props.active ?? "auto", class: props.class })
}
export function PillGroupIndicator(props: {
  orientation?: "horizontal" | "vertical"
} = {}): JSX.Element {
  const indicatorRef = { current: null as HTMLSpanElement | null }
  createEffect(() => [props.orientation] as const, ([currentOrientation]) => {
    const indicator = indicatorRef.current
    const container = indicator?.parentElement
    if (!indicator || !container)
      return
    let previousSize: number | undefined
    let previousOffset: number | undefined
    const update = (): void => {
      const activeItem = container.querySelector<HTMLElement>("[aria-current=page], [data-checked], [data-selected]")
      if (!activeItem)
        return
      const vertical = currentOrientation === "vertical"
      // Read both values before writing. Reading the offset after changing the
      // indicator's size forces another layout during the navigation update.
      const size = vertical ? activeItem.offsetHeight : activeItem.offsetWidth
      const offset = vertical ? activeItem.offsetTop : activeItem.offsetLeft
      if (size === previousSize && offset === previousOffset)
        return
      previousSize = size
      previousOffset = offset
      if (vertical) {
        indicator.style.height = `${size}px`
        indicator.style.transform = `translate3d(0, ${offset}px, 0)`
      } else {
        indicator.style.width = `${size}px`
        indicator.style.transform = `translate3d(${offset}px, 0, 0)`
      }
      if (!indicator.hasAttribute("data-ready")) {
        void indicator.offsetWidth
        indicator.dataset.ready = ""
      }
    }
    update()
    const mutationObserver = new MutationObserver(update)
    mutationObserver.observe(container, {
      attributeFilter: ["aria-current", "data-checked", "data-selected"],
      attributes: true,
      childList: true,
      subtree: true,
    })
    const resizeObserver = new ResizeObserver(update)
    resizeObserver.observe(container)
    return () => {
      mutationObserver.disconnect()
      resizeObserver.disconnect()
    }
  })
  return (
    <span
      ref={(element) => {
        indicatorRef.current = element
      }}
      aria-hidden="true"
      data-slot="pill-group-indicator"
      class={pillIndicatorStyle({ orientation: props.orientation ?? "horizontal" })}
    />
  )
}
