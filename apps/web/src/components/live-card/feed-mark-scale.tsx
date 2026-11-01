import type { JSX } from "@solidjs/web"
import type { NewsItem } from "@/typings/feed"
import { createContext, createEffect, createMemo, createSignal } from "solid-js"
import { getSemanticImageScale } from "@/lib/feed/normalize-semantic-image"

export const FeedMarkScaleContext = createContext({ scale: 1, pending: false })

export function FeedMarkScaleProvider(props: { items: readonly NewsItem[], feedKey: string, children: JSX.Element }): JSX.Element {
  const target = createMemo(() => ({
    feedKey: props.feedKey,
    src: props.items.find(item => item.mark)?.mark?.src,
  }), { equals: (previous, next) => previous.feedKey === next.feedKey && previous.src === next.src })
  const [result, setResult] = createSignal<{ target: ReturnType<typeof target>, scale: number }>()
  createEffect(target, (current) => {
    if (!current.src)
      return
    let active = true
    const settle = (scale: number): void => {
      if (active)
        setResult({ target: current, scale })
    }
    void getSemanticImageScale(current.src, current.feedKey).then(settle, () => settle(1))
    return () => {
      active = false
    }
  })
  const calibration = {
    get scale() {
      return result()?.target === target() ? result()!.scale : 1
    },
    get pending() {
      return Boolean(target().src && result()?.target !== target())
    },
  }
  return <FeedMarkScaleContext value={calibration}>{props.children}</FeedMarkScaleContext>
}
