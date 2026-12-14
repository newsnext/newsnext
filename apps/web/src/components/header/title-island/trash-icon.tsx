import type { JSX } from "@solidjs/web"
import { motionDuration } from "@newsnext/ui/lib/animate"
import { animate } from "motion/mini"
import { createEffect } from "solid-js"
import { PhTrash } from "../../icons/ph"

export function TrashIcon(props: {
  active: boolean
}): JSX.Element {
  const scope = { current: undefined as HTMLDivElement | undefined }
  createEffect(() => [props.active, animate, scope] as const, ([currentActive, currentAnimate, currentScope]) => {
    const icon = currentScope.current
    if (!icon)
      return
    if (!currentActive && icon.style.scale === "1" && icon.style.rotate === "0deg")
      return
    // Mini animates the native CSS scale and rotate properties independently.
    const animation = currentAnimate(icon, {
      scale: currentActive ? 1.12 : 1,
      rotate: currentActive ? ["-5deg", "5deg", "0deg"] : "0deg",
    }, { duration: motionDuration(0.2), ease: "easeOut" })
    return animation.stop
  })
  return (
    <div
      ref={(node) => {
        scope.current = node
      }}
      style={{ scale: 1, rotate: "0deg" }}
    >
      <PhTrash class="size-7" />
    </div>
  )
}
