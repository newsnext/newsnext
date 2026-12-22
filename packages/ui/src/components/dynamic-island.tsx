import type { JSX } from "@solidjs/web"
import type { AnimationPlaybackControls } from "motion"
import type { SquircleStyle } from "../lib/squircle"
import { spring } from "motion"
import { animate } from "motion/mini"
import { createEffect, createMemo, createSignal, For, onSettled } from "solid-js"
import { animateElement, finishOnReducedMotion, prefersReducedMotion } from "../lib/animate"
import { resolveSquircleStyle } from "../lib/squircle"
import { cn } from "../lib/utils"
import "./dynamic-island.css"

export interface DynamicIslandPanel {
  content: JSX.Element
  width: number
  height: number
  shapeOnly?: boolean
  onDismiss?: () => void
}
interface DynamicIslandProps {
  top: number
  expanded: DynamicIslandPanel | null
  onActivate?: () => void
  outerDecoration?: JSX.Element
  children?: JSX.Element
}

const compact = { width: 150, height: 40 }
const expandedRadius = 32

// Static material for surfaces that own their own positioning and gestures.
export function DynamicIslandBackdrop() {
  const shape = resolveSquircleStyle(expandedRadius)
  return (
    <div
      aria-hidden="true"
      data-state="large"
      class="dynamic-island-shell pointer-events-none absolute inset-0"
      style={{ "border-radius": shape["border-radius"], "corner-shape": shape["corner-shape"] } as SquircleStyle}
    >
      <div class="dynamic-island-surface absolute inset-0" style={shape} />
    </div>
  )
}

const shapeSpring = { type: spring, stiffness: 420, damping: 34, mass: 0.82 } as const
interface IslandPanelState { panel: DynamicIslandPanel | null, animate: boolean }
function IslandPanel(props: { active: boolean, animate: boolean, clip: boolean, onExit: () => void, children?: JSX.Element }) {
  let element: HTMLDivElement | undefined
  let animation: Animation | undefined
  createEffect(() => [props.active, props.animate] as const, ([active, enter], previous) => {
    if (!element || (!previous && !enter))
      return
    const current = getComputedStyle(element)
    const from = previous ? { opacity: current.opacity, transform: current.transform, filter: current.filter } : { opacity: 0, transform: "scale(0.92)", filter: "blur(5px)" }
    animation?.cancel()
    const to = active ? { opacity: 1, transform: "scale(1)", filter: "blur(0px)" } : { opacity: 0, transform: "scale(0.96)", filter: "blur(3px)" }
    animation = animateElement(element, [from, to], { duration: 180, easing: "cubic-bezier(0,0,.58,1)", fill: "both" })
    if (!active)
      animation.addEventListener("finish", () => props.onExit(), { once: true })
  })
  onSettled(() => () => animation?.cancel())
  return (
    <div
      ref={(node) => {
        element = node
      }}
      aria-hidden={props.active ? undefined : "true"}
      inert={!props.active}
      class="absolute inset-0 z-1"
      style={props.clip ? { "overflow": "hidden", "border-radius": `${expandedRadius}px` } : undefined}
    >
      {props.children}
    </div>
  )
}
export function DynamicIsland(props: DynamicIslandProps) {
  const expanded = createMemo(() => props.expanded !== null)
  const shape = resolveSquircleStyle(expandedRadius)
  let element: HTMLDivElement | undefined
  let shapeAnimation: AnimationPlaybackControls | undefined
  let pressAnimation: AnimationPlaybackControls | undefined
  const [panels, setPanels] = createSignal<IslandPanelState[]>((previous) => {
    const panel = props.expanded
    const last = previous?.at(-1)
    if (previous && last?.panel === panel) return previous
    // Retain content only for a crossfade. Drag targets leave with the gesture.
    if (!last || panel?.shapeOnly || last.panel?.shapeOnly || (last.panel && panel))
      return [{ panel, animate: false }]
    return [last, { panel, animate: true }]
  })
  // Removing an exited panel must not restart the active panel's animation.
  const activePanel = createMemo(() => panels().at(-1))
  const activate = () => {
    if (props.expanded) {
      props.expanded.onDismiss?.()
      return
    }
    navigator.vibrate?.(30)
    props.onActivate?.()
  }
  // Clip only the targets so their scroller needs no native squircle mask.
  const dragBackdrop = createMemo(() => {
    const panel = props.expanded
    if (!panel?.shapeOnly || !shape["corner-shape"] || panel.width <= 0 || panel.height <= 0)
      return
    return {
      "--island-width": `${panel.width}px`,
      "--island-height": `${panel.height}px`,
      "--island-radius": shape["border-radius"],
    }
  })
  createEffect(() => {
    const panel = props.expanded
    const { width, height } = panel ?? compact
    return {
      isCompact: !panel,
      shapeOnly: !!panel?.shapeOnly,
      values: {
        width: `${width}px`,
        height: `${height}px`,
        borderRadius: panel ? shape["border-radius"] : `${compact.height / 2}px`,
        transform: "scale(1)",
      },
    }
  }, ({ values, isCompact }, previous) => {
    if (!element)
      return
    shapeAnimation?.stop()
    if (!previous || prefersReducedMotion()) {
      shapeAnimation?.cancel()
      element.removeAttribute("data-collapsing")
      Object.assign(element.style, values)
      return
    }
    const animation = animate(element, values, shapeSpring)
    shapeAnimation = animation
    // Restore the resting shadow only after the shell reaches its compact size.
    const collapsing = isCompact && previous.shapeOnly
    element.toggleAttribute("data-collapsing", collapsing)
    if (collapsing) {
      void animation.finished.then(() => {
        if (shapeAnimation === animation) element?.removeAttribute("data-collapsing")
      })
    }
  })
  const press = (pressed: boolean) => {
    if (!element || expanded())
      return
    pressAnimation?.stop()
    const transform = pressed ? "scale(0.975)" : "scale(1)"
    if (prefersReducedMotion()) {
      pressAnimation?.cancel()
      element.style.transform = transform
    } else {
      pressAnimation = animate(element, { transform }, shapeSpring)
    }
  }
  onSettled(() => {
    const stop = finishOnReducedMotion(() => {
      shapeAnimation?.complete()
      pressAnimation?.complete()
    })
    return () => {
      stop()
      shapeAnimation?.stop()
      pressAnimation?.stop()
    }
  })
  createEffect(() => props.expanded?.onDismiss, (dismiss) => {
    if (!dismiss)
      return
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !element?.contains(event.target))
        dismiss()
    }
    document.addEventListener("pointerdown", outside)
    window.addEventListener("scroll", dismiss, true)
    return () => {
      document.removeEventListener("pointerdown", outside)
      window.removeEventListener("scroll", dismiss, true)
    }
  })
  return (
    <div class="pointer-events-none absolute inset-x-0 z-9999" style={{ top: `${props.top}px` }}>
      <div class="pointer-events-auto absolute left-1/2 top-0 -translate-x-1/2">
        <div
          ref={(node) => {
            element = node
          }}
          data-state={expanded() ? "large" : "small"}
          data-shape-only={props.expanded?.shapeOnly ? "" : undefined}
          data-scale-backdrop={dragBackdrop() ? "" : undefined}
          role={expanded() ? undefined : "button"}
          tabindex={expanded() ? undefined : 0}
          aria-expanded={expanded() ? undefined : "false"}
          class="dynamic-island-shell relative transform-gpu focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-theme-400 focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          style={{ "corner-shape": expanded() ? shape["corner-shape"] : undefined, ...dragBackdrop() } as SquircleStyle}
          onPointerDown={() => press(true)}
          onPointerUp={() => press(false)}
          onPointerCancel={() => press(false)}
          onPointerLeave={() => press(false)}
          onClick={activate}
          onKeyDown={(event) => {
            if (expanded() || !["Enter", " "].includes(event.key) || event.repeat || event.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
              return
            event.preventDefault()
            event.stopPropagation()
            activate()
          }}
        >
          {!expanded() && props.outerDecoration}
          <div
            style={expanded() ? { "clip-path": shape["clip-path"], "corner-shape": shape["corner-shape"] } as SquircleStyle : undefined}
            class={cn("dynamic-island-surface absolute inset-0 rounded-[inherit] text-foreground", !dragBackdrop() && "overflow-hidden", !expanded() && "select-none")}
          >
            <For each={panels()}>
              {entry => (
                <IslandPanel
                  active={entry === activePanel()}
                  animate={entry.animate}
                  clip={!!dragBackdrop()}
                  onExit={() => setPanels(previous => previous.filter(value => value !== entry))}
                >
                  {entry.panel ? entry.panel.content : props.children}
                </IslandPanel>
              )}
            </For>
          </div>
        </div>
      </div>
    </div>
  )
}
