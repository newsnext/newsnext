import type { SquircleFallback } from "@newsnext/ui/lib/squircle"
import type { ComponentProps, JSX } from "@solidjs/web"
import { getClippedSquircleRendering, getSquircleRendering, resolveSquircleRendering, resolveSquircleStyle } from "@newsnext/ui/lib/squircle"
import { cn } from "@newsnext/ui/lib/utils"
import { createMemo, omit } from "solid-js"
import { tv } from "tailwind-variants"

const squircleBoxStyle = tv({
  base: "overflow-hidden",
  variants: {
    modal: { true: "relative isolate bg-background p-2.5 dialog-surface zenith-theme-400/60" },
  },
})
type SquircleRadius = "sm" | "md" | "lg" | "xl" | "2xl" | "3xl" | "4xl"
type SquircleVariant = "default" | "modal-shell"
const squircleRadiusValues = {
  "sm": 4,
  "md": 6,
  "lg": 8,
  "xl": 12,
  "2xl": 16,
  "3xl": 24,
  "4xl": 32,
} satisfies Record<SquircleRadius, number>
interface SquircleBoxProps extends Omit<ComponentProps<"div">, "style"> {
  style?: JSX.CSSProperties
  fallback?: SquircleFallback
  nativeCorners?: boolean
  radius?: SquircleRadius | number
  variant?: SquircleVariant
}
function resolveRadius(radius: SquircleBoxProps["radius"]) {
  if (typeof radius === "number") {
    return radius
  }
  return squircleRadiusValues[radius ?? "2xl"]
}
function SquircleBox(props: SquircleBoxProps): JSX.Element {
  const rest = omit(props, "class", "fallback", "nativeCorners", "radius", "variant", "style")
  const resolvedRadius = createMemo(() => resolveRadius(props.radius))
  const squircleStyle = createMemo(() => resolveSquircleStyle(resolvedRadius(), resolveSquircleRendering(props.nativeCorners === false ? getClippedSquircleRendering() : getSquircleRendering(), props.fallback)))
  return (
    <div
      {...rest}
      data-squircle
      class={squircleBoxStyle({ modal: Boolean((props.variant ?? "default") === "modal-shell"), class: cn(props.class) })}
      style={{
        ...props.style,
        ...squircleStyle(),
      }}
    />
  )
}
export { SquircleBox }
export type { SquircleRadius }
