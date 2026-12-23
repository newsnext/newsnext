import type { JSX } from "@solidjs/web"
import { onSettled } from "solid-js"

function PreviewSurface(props: { children: JSX.Element, flush?: boolean }) {
  return <div data-preview-surface class={["min-w-0 curve-panel border border-border/50 bg-background/60", props.flush ? "overflow-hidden" : "space-y-4 p-4"]}>{props.children}</div>
}

export function Section(props: { title: string, children: JSX.Element, surface?: boolean }) {
  return (
    <section class="min-w-0 space-y-3">
      <h2 class="text-sm font-medium">{props.title}</h2>
      {props.surface ? <PreviewSurface>{props.children}</PreviewSurface> : props.children}
    </section>
  )
}

export function StateGrid(props: { children: JSX.Element, wide?: boolean }) {
  return <div class={["grid items-start gap-6", props.wide ? "grid-cols-[repeat(auto-fit,minmax(min(100%,26rem),1fr))]" : "grid-cols-[repeat(auto-fit,minmax(min(100%,20rem),1fr))]"]}>{props.children}</div>
}

export function State(props: { title: string, children: JSX.Element, flush?: boolean }) {
  return (
    <section data-preview-state-name={props.title} class="min-w-0 space-y-3">
      <h3 class="text-xs font-medium text-muted-foreground">{props.title}</h3>
      <PreviewSurface flush={props.flush}>{props.children}</PreviewSurface>
    </section>
  )
}

// Enter states owned by a component through its controls, after each render settles.
export function initializeState(root: () => HTMLElement | undefined, ...steps: ((element: HTMLElement) => void)[]) {
  onSettled(() => {
    let step = 0
    let frame = requestAnimationFrame(advance)
    function advance() {
      const element = root()
      if (!element)
        return
      steps[step++]?.(element)
      if (step < steps.length)
        frame = requestAnimationFrame(advance)
    }
    return () => cancelAnimationFrame(frame)
  })
}
