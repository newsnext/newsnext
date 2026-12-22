import type { JSX } from "@solidjs/web"
import { getCssShape } from "@newsnext/ui/lib/figma-squircle"

type SquircleRendering = "corner-shape" | "shape" | "round"
interface SquircleStyle extends JSX.CSSProperties {
  "corner-shape"?: "squircle"
}
function getSquircleRendering(): SquircleRendering {
  if (typeof CSS === "undefined")
    return "round"
  if (CSS.supports("corner-shape", "squircle"))
    return "corner-shape"
  if (CSS.supports("clip-path", getCssShape(1)))
    return "shape"
  return "round"
}
function resolveSquircleStyle(radius: number, rendering = getSquircleRendering()): SquircleStyle {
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
export { resolveSquircleStyle }
export type { SquircleStyle }
