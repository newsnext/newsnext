import type { JSX } from "@solidjs/web"
import { cn } from "@newsnext/ui/lib/utils"
import { CardContentBackground } from "@/components/card-shell/card-refresh"
import { CardSurface } from "@/components/card-shell/card-surface"
import "./card-shell.css"

export function CardShell(props: {
  header: JSX.Element
  children: JSX.Element
  class?: string
}): JSX.Element {
  return (
    <div data-card-shell class={cn("relative h-full min-h-0 [text-autospace:normal] **:scrollbar-hidden", props.class)}>
      <CardSurface />
      <div class="relative flex h-full min-h-0 flex-col p-2">
        {props.header}
        {props.children}
      </div>
    </div>
  )
}
export function CardBackContent(props: {
  footer?: JSX.Element
  children: JSX.Element
}): JSX.Element {
  return (
    <div class="relative min-h-0 flex-1 overflow-hidden">
      <CardContentBackground />
      <div tabindex={0} onPointerDown={event => event.stopPropagation()} class="relative size-full overflow-auto rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset">
        <div class="flex min-h-full flex-col px-4 py-1">
          <div class="divide-y divide-border/50 text-sm">{props.children}</div>
          <footer class="mt-auto border-t border-border/50 py-1 empty:hidden">{props.footer}</footer>
        </div>
      </div>
    </div>
  )
}
