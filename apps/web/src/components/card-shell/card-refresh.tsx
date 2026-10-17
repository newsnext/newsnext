import { SquircleBox } from "@newsnext/ui/components/squircle"
import { cn } from "@newsnext/ui/lib/utils"

export function CardContentBackground({ isFetching = false }: { isFetching?: boolean }): React.JSX.Element {
  return <SquircleBox aria-hidden radius="2xl" className={cn("pointer-events-none absolute inset-0 zenith-base-background/70 zenith-theme-400", isFetching && "animate-pulse")} />
}

export function CardContentTransition({ isFetching, children, className }: {
  isFetching: boolean
  children: React.ReactNode
  className?: string
}): React.JSX.Element {
  return <div aria-busy={isFetching} className={cn("min-h-full transition-opacity duration-500", isFetching && "opacity-20", className)}>{children}</div>
}
