import type { JSX } from "@solidjs/web"
import { SquircleBox } from "@newsnext/ui/components/squircle"
import { cn } from "@newsnext/ui/lib/utils"
// Outer shell: 3xl squircle at theme-400/45 (no ring; layered translucency
// is the boundary). Inner 2xl panel composed by callers.
interface CardSurfaceProps {
  class?: string
}
export function CardSurface(props: CardSurfaceProps): JSX.Element {
  return (<SquircleBox aria-hidden="true" data-card-surface radius="3xl" class={cn("pointer-events-none absolute inset-0 bg-theme-400/45", props.class)} />)
}
