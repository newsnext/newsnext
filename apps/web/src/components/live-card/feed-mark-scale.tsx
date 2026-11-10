import type { JSX } from "@solidjs/web"
import type { NewsItem } from "@/types/feed"
import { ImageRequestContext } from "@newsnext/ui/hooks/use-proxied-image"
import { createContext, createEffect, createMemo, createSignal, useContext } from "solid-js"
import { getSemanticImageScale } from "@/lib/feed/normalize-semantic-image"

export const FeedMarkScaleContext = createContext({ scale: 1, pending: false })

export function FeedMarkScaleProvider(props: { items: readonly NewsItem[], feedKey: string, children: JSX.Element }): JSX.Element {
  const imageScope = useContext(ImageRequestContext)
  const target = createMemo(() => ({
    feedKey: props.feedKey,
    feedId: imageScope.feedId,
    revision: imageScope.revision,
    src: props.items.find(item => item.mark)?.mark?.src,
  }), { equals: (previous, next) => previous.feedKey === next.feedKey && previous.src === next.src && previous.feedId === next.feedId && previous.revision === next.revision })
  const [result, setResult] = createSignal<{ target: ReturnType<typeof target>, scale: number }>()
  createEffect(() => ({ target: target(), active: imageScope.active !== false }), ({ target: current, active }) => {
    if (!active || !current.src)
      return
    const controller = new AbortController()
    const settle = (scale: number): void => {
      if (!controller.signal.aborted)
        setResult({ target: current, scale })
    }
    void getSemanticImageScale(current.src, current.feedKey, current.feedId, current.revision, controller.signal).then(settle, () => settle(1))
    return () => controller.abort()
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
