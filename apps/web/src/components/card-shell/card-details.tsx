import type { JSX } from "@solidjs/web"
import { cn } from "@newsnext/ui/lib/utils"
import { PhCaretDown } from "@/components/icons/ph"

export function CardDetails(props: {
  title: string
  summary: JSX.Element
  keepSummary?: boolean
  initiallyOpen?: boolean
  children: JSX.Element
}) {
  return (
    <details class="card-details group/details" open={props.initiallyOpen}>
      <summary class="flex min-h-11 group-data-short/widget:min-h-9 cursor-pointer list-none items-center gap-2 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
        <span class="shrink-0 font-semibold">{props.title}</span>
        <span class={cn("ml-auto truncate text-xs text-muted-foreground", !props.keepSummary && "motion-safe:transition-opacity motion-safe:duration-150 group-open/details:opacity-0")}>{props.summary}</span>
        <PhCaretDown class="size-3.5 shrink-0 text-muted-foreground motion-safe:transition-transform motion-safe:duration-150 group-open/details:rotate-180" />
      </summary>
      {props.children}
    </details>
  )
}
