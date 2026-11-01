import type { Accessor } from "solid-js"
import type { NewsItem } from "@/typings/feed"
import { createEffect, createMemo, createSignal } from "solid-js"
import { getSemanticImageScale } from "@/lib/feed/normalize-semantic-image"

interface FeedMarkScaleGroup {
  items: readonly NewsItem[]
  feedKey: string
}
const EMPTY_SCALES = new Map<string, number>()
export function useFeedMarkScales(groups: Accessor<readonly FeedMarkScaleGroup[]>): Accessor<ReadonlyMap<string, number>> {
  const targets = createMemo(() => groups().flatMap((group) => {
    const src = group.items.find(item => item.mark)?.mark?.src
    return src ? [{ feedKey: group.feedKey, src }] : []
  }), { equals: (previous, next) => previous.length === next.length && previous.every((target, index) => target.feedKey === next[index]!.feedKey && target.src === next[index]!.src) })
  const key = createMemo(() => JSON.stringify(targets()))
  const [state, setState] = createSignal<{
    key: string
    scales: ReadonlyMap<string, number>
  }>()
  createEffect(() => ({ targets: targets(), key: key() }), ({ targets, key }) => {
    if (!targets.length)
      return
    let active = true
    void Promise.all(targets.map(async ({ feedKey, src }) => {
      try {
        const scale = await getSemanticImageScale(src, feedKey)
        return scale ? [feedKey, scale] as const : undefined
      } catch {
        return undefined
      }
    })).then((entries) => {
      if (active)
        setState({ key, scales: new Map(entries.filter(entry => entry !== undefined)) })
    })
    return () => {
      active = false
    }
  })
  return createMemo(() => state()?.key === key() ? state()!.scales : EMPTY_SCALES)
}
