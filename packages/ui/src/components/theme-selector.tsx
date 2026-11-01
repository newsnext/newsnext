import type { Color } from "@newsnext/shared/types"
import type { JSX } from "@solidjs/web"
import { COLORS } from "@newsnext/shared/constants"
import { RadioGroup, RadioGroupItem } from "@newsnext/ui/components/radio-group"
import { ThemeIcon } from "@newsnext/ui/components/theme-icon"
import { cn } from "@newsnext/ui/lib/utils"
import { animate, spring } from "motion"
import { createEffect, createSignal, onSettled } from "solid-js"
import { tv } from "tailwind-variants"
import { finishOnReducedMotion, prefersReducedMotion } from "../lib/animate"

const themeOptionStyle = tv({ base: "text-theme-500 relative size-8 cursor-default self-center justify-self-center outline-none transition-transform hover:scale-110 focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50" })
export interface ThemeSelectorProps {
  value: Color
  onValueChange: (color: Color) => void
}
export function ThemeSelector(props: ThemeSelectorProps): JSX.Element {
  const [root, setRoot] = createSignal<HTMLDivElement | undefined>(undefined, { ownedWrite: true })
  let marker: HTMLSpanElement | undefined
  let animation: ReturnType<typeof animate> | undefined
  createEffect(() => [props.value, root()] as const, ([color, container]) => {
    if (!container)
      return
    let lastTarget = ""
    const update = () => {
      const item = container.querySelector<HTMLInputElement>(`input[value="${color}"]`)?.closest<HTMLElement>("[data-slot=radio-group-item]")
      if (!item || !marker || !container.isConnected)
        return
      const box = container.getBoundingClientRect()
      const itemBox = item.getBoundingClientRect()
      const target = { left: `${itemBox.left - box.left + itemBox.width / 2 - 2}px`, top: `${itemBox.bottom - box.top}px`, backgroundColor: getComputedStyle(item).getPropertyValue("--color-theme-500") }
      if (JSON.stringify(target) === lastTarget)
        return
      lastTarget = JSON.stringify(target)
      animation?.stop()
      if (!marker.dataset.ready || prefersReducedMotion()) {
        animation?.cancel()
        Object.assign(marker.style, target)
        marker.style.visibility = "visible"
        marker.dataset.ready = ""
        return
      }
      animation = animate(marker, target, { type: spring, stiffness: 500, damping: 30 })
    }
    update()
    const frame = requestAnimationFrame(update)
    const observer = new ResizeObserver(update)
    observer.observe(container)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
    }
  })
  onSettled(() => {
    const stop = finishOnReducedMotion(() => animation?.complete())
    return () => {
      stop()
      animation?.stop()
    }
  })
  return (
    <RadioGroup
      ref={setRoot}
      variant="icon"
      data-slot="theme-selector"
      aria-label="Theme color"
      class="relative grid h-full w-full grid-cols-[repeat(6,2rem)] place-content-center gap-2"
      value={props.value}
      onValueChange={props.onValueChange}
      onClick={event => event.stopPropagation()}
    >
      <span
        ref={(node) => {
          marker = node
        }}
        aria-hidden="true"
        class="pointer-events-none absolute size-1 rounded-full"
        style={{ visibility: "hidden" }}
      />
      {COLORS.map(color => (
        <RadioGroupItem data-slot="theme-selector-item" value={color} class={themeOptionStyle({ class: cn(color) })} title={color} aria-label={`${color} theme`}>
          <ThemeIcon class="size-full p-0.5" color={color} />
        </RadioGroupItem>
      ))}
    </RadioGroup>
  )
}
