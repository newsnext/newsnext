import type { NewsItem } from "@/typings/feed"
import { useEffect, useState } from "react"
import { getSemanticImageScale } from "@/lib/feed/normalize-semantic-image"

interface FeedMarkScaleGroup {
  items: readonly NewsItem[]
  feedKey: string
}

const EMPTY_SCALES = new Map<string, number>()

export function useFeedMarkScales(
  groups: readonly FeedMarkScaleGroup[],
): ReadonlyMap<string, number> {
  const [state, setState] = useState<{
    groups: readonly FeedMarkScaleGroup[]
    scales: ReadonlyMap<string, number>
  }>()

  useEffect(() => {
    const targets = groups.flatMap(({ items, feedKey }) => {
      const src = items.find(item => item.mark)?.mark?.src
      return src ? [{ feedKey, src }] : []
    })
    if (targets.length === 0) return

    let active = true
    Promise.all(targets.map(async ({ feedKey, src }) => {
      try {
        const scale = await getSemanticImageScale(src, feedKey)
        return scale ? [feedKey, scale] as const : undefined
      } catch {
        return undefined
      }
    })).then((entries) => {
      if (!active) return
      setState({
        groups,
        scales: new Map(entries.filter(entry => entry !== undefined)),
      })
    })

    return () => {
      active = false
    }
  }, [groups])

  return state?.groups === groups ? state.scales : EMPTY_SCALES
}
