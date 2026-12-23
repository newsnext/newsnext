import type { ComponentProps, JSX } from "@solidjs/web"
import type { SquircleRadius } from "@newsnext/ui/lib/squircle"
import { squircleClasses } from "@newsnext/ui/lib/squircle"
import { cn } from "@newsnext/ui/lib/utils"
import { omit, onSettled } from "solid-js"

// CSS scales all overlapping radii by one factor. Percentages in shape()
// resolve per axis, so use the shorter border-box side for both axes.
// Only the path fallback subscribes. The limit affects paint, never layout.
let sizes: ResizeObserver | undefined
export function squircleLimitRef() {
  if (CSS.supports("corner-shape", "squircle") || !CSS.supports("clip-path", "shape(from 0 0, line to 1px 1px, close)")) return
  let element: HTMLElement | undefined
  onSettled(() => {
    const target = element
    if (!target) return
    sizes ??= new ResizeObserver((entries) => {
      for (const entry of entries) {
        const size = entry.borderBoxSize[0]
        if (size && entry.target instanceof HTMLElement)
          entry.target.style.setProperty("--curve-limit", `${Math.min(size.inlineSize, size.blockSize) / 2}px`)
      }
    })
    sizes.observe(target, { box: "border-box" })
    return () => sizes?.unobserve(target)
  })
  return (node: HTMLElement) => {
    element = node
  }
}

export function SquircleBox(props: ComponentProps<"div"> & { radius: SquircleRadius }): JSX.Element {
  const rest = omit(props, "class", "radius", "ref")
  const limitRef = squircleLimitRef()
  return (
    <div
      {...rest}
      ref={[props.ref, limitRef]}
      data-squircle
      class={cn("overflow-hidden clip-squircle", squircleClasses[props.radius], props.class)}
    />
  )
}
