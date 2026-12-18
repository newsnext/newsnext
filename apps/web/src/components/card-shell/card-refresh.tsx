import type { JSX } from "@solidjs/web"
import { SquircleBox } from "@newsnext/ui/components/squircle"
import { cn } from "@newsnext/ui/lib/utils"

export function CardContentBackground(props: {
  isFetching?: boolean
}): JSX.Element {
  return <SquircleBox data-card-panel aria-hidden="true" radius="2xl" class={cn("pointer-events-none absolute inset-0 zenith-base-background/70 zenith-theme-400", (props.isFetching ?? false) && "animate-pulse")} />
}
