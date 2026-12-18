import type { JSX } from "@solidjs/web"
import type { AnimationPlaybackControls } from "motion"
import type { SquircleFallback, SquircleRendering, SquircleStyle } from "../lib/squircle"
import { spring } from "motion"
import { animate } from "motion/mini"
import { createEffect, createMemo, createSignal, For, onSettled } from "solid-js"
import { useClickAway } from "../hooks/use-click-away"
import { animateElement, finishOnReducedMotion, prefersReducedMotion } from "../lib/animate"
import { getSquircleRendering, resolveSquircleRendering, resolveSquircleStyle } from "../lib/squircle"
import { cn } from "../lib/utils"
import "./dynamic-island.css"

const unit = (value: number | string) => typeof value === "number" ? `${value}px` : value
export interface DynamicIslandProps {
  class?: string
  top?: number | string
  expanded?: boolean
  blockOutsideInteraction?: boolean
  smallClassName?: string
  smallWidth?: number | string
  smallHeight?: number | string
  largeClassName?: string
  largeWidth?: number | string
  largeHeight?: number | string
  largeRadius?: number | string
  fallback?: SquircleFallback
  cornerRendering?: SquircleRendering
  wrapperClassName?: string
  initialAnimation?: boolean
  onChange?: (isSmall: boolean) => void
  outerDecoration?: (isSmall: boolean) => JSX.Element
  children?: (isSmall: boolean, helpers: {
    close: () => void
  }) => JSX.Element
}

const expandedRadius = 32

// Static material for surfaces that own their own positioning and gestures.
export function DynamicIslandBackdrop() {
  const shape = resolveSquircleStyle(expandedRadius, getSquircleRendering())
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
interface IslandPanelState { small: boolean, animate: boolean }
function IslandPanel(props: { active: boolean, animate: boolean, panelRef: (node: HTMLDivElement) => void, onExit: () => void, children?: JSX.Element }) {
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
      ref={[(node) => {
        element = node
      }, node => props.panelRef(node)]}
      aria-hidden={props.active ? undefined : "true"}
      inert={!props.active}
      class="absolute inset-0 z-1"
    >
      {props.children}
    </div>
  )
}
export function DynamicIsland(props: DynamicIslandProps) {
  const [localExpanded, setLocalExpanded] = createSignal(false)
  const expanded = createMemo(() => props.expanded ?? localExpanded())
  let wrapper: HTMLDivElement | undefined, element: HTMLDivElement | undefined, panel: HTMLDivElement | undefined
  let focusPanel = false
  let restoreFocus = false
  let shapeAnimation: AnimationPlaybackControls | undefined
  let pressAnimation: AnimationPlaybackControls | undefined
  const [panels, setPanels] = createSignal<IslandPanelState[]>((previous) => {
    const small = !expanded()
    return previous?.at(-1)?.small === small ? previous : [...(previous?.slice(-1) ?? []), { small, animate: Boolean(previous) }]
  })
  const close = () => {
    if (!expanded())
      return
    if (props.blockOutsideInteraction !== false && element?.contains(document.activeElement))
      restoreFocus = true
    focusPanel = false
    if (props.expanded === undefined)
      setLocalExpanded(false)
    props.onChange?.(true)
  }
  const open = () => {
    if (expanded())
      return
    navigator.vibrate?.(30)
    if (props.expanded === undefined)
      setLocalExpanded(true)
    props.onChange?.(false)
  }
  const shape = createMemo(() => {
    const radius = props.largeRadius ?? expandedRadius
    if (typeof radius !== "number")
      return { "border-radius": radius }
    const rendering = resolveSquircleRendering(props.cornerRendering ?? getSquircleRendering(), props.fallback)
    return resolveSquircleStyle(radius, rendering)
  })
  createEffect(() => ({
    width: unit(expanded() ? props.largeWidth ?? 400 : props.smallWidth ?? 96),
    height: unit(expanded() ? props.largeHeight ?? 180 : props.smallHeight ?? 30),
    borderRadius: expanded() ? shape()["border-radius"] : typeof (props.smallHeight ?? 30) === "number" ? `${Number(props.smallHeight ?? 30) / 2}px` : `calc(${props.smallHeight} / 2)`,
    initial: props.initialAnimation,
  }), (target, previous) => {
    if (!element)
      return
    shapeAnimation?.stop()
    if (!previous && target.initial) {
      element.style.opacity = "0"
      element.style.transform = "scale(0.88)"
    } else {
      element.style.opacity = "1"
    }
    // Even a 1-to-1 opacity animation isolates the surface from its backdrop.
    // Reserve the shell fade for its optional initial entrance.
    const values = {
      width: target.width,
      height: target.height,
      borderRadius: target.borderRadius,
      transform: "scale(1)",
      ...(!previous && target.initial ? { opacity: 1 } : {}),
    }
    if ((!previous && !target.initial) || prefersReducedMotion()) {
      // A finished native animation can still fill over a new inline value.
      shapeAnimation?.cancel()
      Object.assign(element.style, values)
      return
    }
    shapeAnimation = animate(element, values, shapeSpring)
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
  useClickAway(close, () => wrapper, "pointerdown")
  onSettled(() => {
    window.addEventListener("scroll", close, true)
    return () => window.removeEventListener("scroll", close, true)
  })
  createEffect(() => ({ expanded: expanded(), blockOutside: props.blockOutsideInteraction }), ({ expanded: value, blockOutside }) => {
    if (!value) {
      if (restoreFocus && (document.activeElement === document.body || element?.contains(document.activeElement)))
        element?.focus({ preventScroll: true })
      restoreFocus = false
      return
    }
    if (blockOutside === false)
      return
    if (focusPanel) {
      const initialFocus = panel?.querySelector<HTMLElement>("[role=\"radio\"][aria-checked=\"true\"],input[type=radio]:checked") ?? panel?.querySelector<HTMLElement>("button:not([disabled]),[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex=\"-1\"])")
      initialFocus?.focus({ preventScroll: true })
      focusPanel = false
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || event.keyCode === 229)
        return
      event.preventDefault()
      restoreFocus = true
      close()
    }
    window.addEventListener("keydown", escape)
    return () => window.removeEventListener("keydown", escape)
  })
  return (
    <div
      ref={(node) => {
        wrapper = node
      }}
      class={cn("pointer-events-none fixed inset-x-0 top-(--top) z-9999", props.wrapperClassName)}
      style={{ "--top": unit(props.top ?? 10) }}
    >
      {expanded() && props.blockOutsideInteraction !== false && <div class="pointer-events-auto fixed inset-0" onClick={close} />}
      <div class="pointer-events-auto absolute left-1/2 top-0 -translate-x-1/2">
        <div
          ref={(node) => {
            element = node
          }}
          data-state={expanded() ? "large" : "small"}
          role={expanded() ? undefined : "button"}
          tabindex={expanded() ? undefined : 0}
          aria-expanded={expanded() ? undefined : "false"}
          class="dynamic-island-shell relative transform-gpu focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-theme-400 focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          style={{ "corner-shape": expanded() ? shape()["corner-shape"] : undefined } as SquircleStyle}
          onPointerDown={() => press(true)}
          onPointerUp={() => press(false)}
          onPointerCancel={() => press(false)}
          onPointerLeave={() => press(false)}
          onClick={() => expanded() ? close() : open()}
          onKeyDown={(event) => {
            if (expanded() || !["Enter", " "].includes(event.key) || event.repeat || event.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
              return
            event.preventDefault()
            event.stopPropagation()
            focusPanel = true
            restoreFocus = true
            open()
          }}
        >
          {props.outerDecoration?.(!expanded())}
          <div
            data-state={expanded() ? "large" : "small"}
            style={expanded() ? { "clip-path": shape()["clip-path"], "corner-shape": shape()["corner-shape"] } as SquircleStyle : undefined}
            class={cn("dynamic-island-surface absolute inset-0 overflow-hidden rounded-[inherit] text-foreground", props.class, expanded() ? props.largeClassName : ["select-none", props.smallClassName])}
          >
            <For each={panels()}>
              {entry => (
                <IslandPanel
                  active={entry === panels().at(-1)}
                  animate={entry.animate}
                  panelRef={(node) => {
                    panel = node
                  }}
                  onExit={() => setPanels(previous => previous.filter(value => value !== entry))}
                >
                  {props.children?.(entry.small, { close })}
                </IslandPanel>
              )}
            </For>
          </div>
        </div>
      </div>
    </div>
  )
}
