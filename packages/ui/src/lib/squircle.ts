import type { JSX } from "@solidjs/web"
import { getCssShape } from "@newsnext/ui/lib/figma-squircle"

type SquircleRendering = "corner-shape" | "shape" | "round"
type SquircleFallback = "border-radius"
interface SquircleStyle extends JSX.CSSProperties {
  "corner-shape"?: "squircle"
}
function getSquircleRendering(): SquircleRendering {
  if (typeof CSS === "undefined")
    return "round"
  if (CSS.supports("corner-shape", "squircle"))
    return "corner-shape"
  return getClippedSquircleRendering()
}
function getClippedSquircleRendering(): SquircleRendering {
  if (typeof CSS === "undefined")
    return "round"
  if (CSS.supports("clip-path", getCssShape(1)))
    return "shape"
  return "round"
}
function resolveSquircleStyle(radius: number, rendering: SquircleRendering): SquircleStyle {
  if (radius === 0)
    return { "border-radius": "0px" }
  if (rendering === "corner-shape") {
    return {
      "border-radius": `${radius * 2}px`,
      "corner-shape": "squircle",
    }
  }
  if (rendering === "shape") {
    return {
      "border-radius": `${radius}px`,
      "clip-path": getCssShape(radius),
    }
  }
  return {
    "border-radius": `${radius}px`,
  }
}
function resolveSquircleRendering(rendering: SquircleRendering, fallback?: SquircleFallback): SquircleRendering {
  if (rendering === "shape" && fallback === "border-radius")
    return "round"
  return rendering
}
export { getClippedSquircleRendering, getSquircleRendering, resolveSquircleRendering, resolveSquircleStyle }
export type { SquircleFallback, SquircleRendering, SquircleStyle }
