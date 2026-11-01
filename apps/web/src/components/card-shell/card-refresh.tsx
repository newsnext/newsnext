import type { JSX } from "@solidjs/web"
import { SquircleBox } from "@newsnext/ui/components/squircle"
import { cn } from "@newsnext/ui/lib/utils"

export function CardContentBackground(props: {
  isFetching?: boolean
}): JSX.Element {
  return <SquircleBox aria-hidden="true" radius="2xl" class={cn("pointer-events-none absolute inset-0 zenith-base-background/70 zenith-theme-400", (props.isFetching ?? false) && "animate-pulse")} />
}
export function CardContentTransition(props: {
  isFetching: boolean
  children: JSX.Element
  class?: string
}): JSX.Element {
  return <div aria-busy={props.isFetching ? "true" : "false"} class={cn("min-h-full transition-opacity duration-500", props.isFetching && "opacity-20", props.class)}>{props.children}</div>
}
