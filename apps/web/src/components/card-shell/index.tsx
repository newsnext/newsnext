import type { JSX } from "@solidjs/web"
import { cn } from "@newsnext/ui/lib/utils"
import { CardContentBackground } from "@/components/card-shell/card-refresh"
import { CardSurface } from "@/components/card-shell/card-surface"

export function CardShell(props: {
  header: JSX.Element
  children: JSX.Element
  class?: string
}): JSX.Element {
  return (
    <div class={cn("relative h-full min-h-0 [text-autospace:normal] **:scrollbar-hidden", props.class)}>
      <CardSurface class="transition-colors duration-300" />
      <div class="relative flex h-full min-h-0 flex-col p-2.5 transition-colors duration-300">
        {props.header}
        {props.children}
      </div>
    </div>
  )
}
export function CardBackContent(props: {
  children: JSX.Element
}): JSX.Element {
  return (
    <div class="relative min-h-0 flex-1 overflow-hidden">
      <CardContentBackground />
      <div tabindex={0} onPointerDown={event => event.stopPropagation()} class="relative size-full overflow-auto rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset">
        <div class="space-y-4 p-3">{props.children}</div>
      </div>
    </div>
  )
}
