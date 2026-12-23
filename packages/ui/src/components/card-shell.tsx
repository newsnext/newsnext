import type { JSX } from "@solidjs/web"
import { cn } from "../lib/utils"
import { SquircleBox } from "./squircle"
import "./card-shell.css"

export function CardShell(props: {
  header: JSX.Element
  children: JSX.Element
  class?: string
}): JSX.Element {
  return (
    <div data-card-shell class={cn("relative h-full min-h-0 curve-shell [text-autospace:normal] **:scrollbar-hidden", props.class)}>
      <SquircleBox aria-hidden="true" data-card-surface radius="shell" class="pointer-events-none absolute inset-0 bg-theme-400/45" />
      <div class="relative flex h-full min-h-0 flex-col gap-(--inset-shell) p-(--inset-shell)">
        {props.header}
        {props.children}
      </div>
    </div>
  )
}

// A single scrolling child can own its clip. A status row must share the panel edge.
export function CardPanel(props: {
  children: JSX.Element
  isFetching?: boolean
  clipOnChild?: boolean
}): JSX.Element {
  return (
    <div class={cn("relative flex min-h-0 flex-1 flex-col curve-panel", !props.clipOnChild && "overflow-hidden")}>
      <SquircleBox
        data-card-panel
        aria-hidden="true"
        radius="panel"
        class={cn("pointer-events-none absolute inset-0 zenith-base-background/82 zenith-theme-400/70 dark:zenith-base-background/70 dark:zenith-theme-400", props.isFetching && "animate-pulse")}
      />
      {props.children}
    </div>
  )
}

export function CardBackContent(props: {
  footer?: JSX.Element
  children: JSX.Element
}): JSX.Element {
  return (
    <CardPanel clipOnChild>
      <div tabindex={0} onPointerDown={event => event.stopPropagation()} class="relative min-h-0 flex-1 overflow-auto curve-inherit outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset">
        <div class="flex min-h-full flex-col p-(--inset-panel)">
          <div class="divide-y divide-border/50 text-sm">{props.children}</div>
          <footer class="mt-auto border-t border-border/50 pt-2 empty:hidden">{props.footer}</footer>
        </div>
      </div>
    </CardPanel>
  )
}
