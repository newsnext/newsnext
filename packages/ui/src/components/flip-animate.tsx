import type { JSX } from "@solidjs/web"
import { cn } from "@newsnext/ui/lib/utils"
import { tv } from "tailwind-variants"
import "./flip-animate.css"

const flipAnimateStyle = tv({
  base: "flip-animate relative w-full h-full perspective-[1200px] [container-type:size]",
})
export interface FlipAnimateProps {
  rotate: "x" | "y"
  flipped: boolean
  class?: string
  duration?: number
  front: JSX.Element
  back: JSX.Element
}
export function FlipAnimate(props: FlipAnimateProps): JSX.Element {
  const sideCSS = "flip-animate-face absolute inset-0 h-full w-full [backface-visibility:hidden]"
  return (
    <div class={flipAnimateStyle({ class: cn(props.class) })} data-axis={props.rotate} style={{ "transition-duration": `${props.duration ?? 600}ms` }}>
      <div
        // Both are required: inert removes the hidden face from focus/tab order while aria-hidden removes it from screen readers.
        class={sideCSS}
        inert={props.flipped}
        aria-hidden={props.flipped ? "true" : "false"}
        data-turned={props.flipped ? "true" : "false"}
      >
        {props.front}
      </div>
      <div class={sideCSS} inert={!props.flipped} aria-hidden={!props.flipped ? "true" : "false"} data-turned={props.flipped ? "false" : "true"} data-reverse>
        {props.back}
      </div>
    </div>
  )
}
