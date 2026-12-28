import type { JSX } from "@solidjs/web"
import type { NewsItem } from "@/types/feed"
import { PhArrowFatUp, PhChatCircle, PhEye, PhHeart, PhRepeat, PhStar } from "@newsnext/ui/components/icons"
import { cn } from "@newsnext/ui/lib/utils"
import { createMemo } from "solid-js"

const compactNumberFormatter = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 1,
})
const exactNumberFormatter = new Intl.NumberFormat("en-US")
function Stat(props: {
  label: string
  value: number
  children: JSX.Element
  large: boolean
}): JSX.Element {
  const accessibleLabel = createMemo(() => `${exactNumberFormatter.format(props.value)} ${props.label}`)
  return (
    <span class="inline-flex items-center gap-1" title={accessibleLabel()} aria-label={accessibleLabel()}>
      <span class={cn("flex shrink-0 items-center justify-center [&>svg]:size-full", props.large ? "size-5" : "size-3.5")} aria-hidden="true">
        {props.children}
      </span>
      <span class="tabular-nums">
        {compactNumberFormatter.format(props.value)}
      </span>
    </span>
  )
}
export function NewsItemStats(props: {
  stats?: NewsItem["stats"]
  class?: string
  size?: "default" | "large"
}): JSX.Element {
  const stats = createMemo(() => props.stats ?? {})
  const large = createMemo(() => (props.size ?? "default") === "large")
  return (
    <>
      {stats().likes === undefined && stats().comments === undefined && stats().reposts === undefined && stats().views === undefined && stats().stars === undefined && stats().score === undefined
        ? null
        : (
            <span class={cn("inline-flex items-center gap-x-2", large() ? "min-w-0 max-w-full flex-wrap gap-y-1 text-sm leading-5" : "h-3.5 text-xs leading-3.5", props.class)}>
              {stats().likes !== undefined && <Stat large={large()} label={stats().likes === 1 ? "like" : "likes"} value={stats().likes!}><PhHeart /></Stat>}
              {stats().comments !== undefined && <Stat large={large()} label={stats().comments === 1 ? "comment" : "comments"} value={stats().comments!}><PhChatCircle /></Stat>}
              {stats().reposts !== undefined && <Stat large={large()} label={stats().reposts === 1 ? "repost" : "reposts"} value={stats().reposts!}><PhRepeat /></Stat>}
              {stats().views !== undefined && <Stat large={large()} label={stats().views === 1 ? "view" : "views"} value={stats().views!}><PhEye /></Stat>}
              {stats().stars !== undefined && <Stat large={large()} label={stats().stars === 1 ? "star" : "stars"} value={stats().stars!}><PhStar /></Stat>}
              {stats().score !== undefined && <Stat large={large()} label={stats().score === 1 ? "point" : "points"} value={stats().score!}><PhArrowFatUp /></Stat>}
            </span>
          )}
    </>
  )
}
