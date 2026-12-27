import type { JSX } from "@solidjs/web"
import type { FeedEntry } from "@newsnext/sdk/models"
import { ImageRequestContext } from "@newsnext/ui/hooks/use-proxied-image"
import { isEqual } from "es-toolkit"
import { createContext, createEffect, createMemo, createSignal, useContext } from "solid-js"
import { getSemanticImageScale } from "@/lib/feed/normalize-semantic-image"

export const FeedMarkScaleContext = createContext({ scale: 1, pending: false })

export function FeedMarkScaleProvider(props: { items: readonly FeedEntry[], feedKey: string, children: JSX.Element }): JSX.Element {
  const imageScope = useContext(ImageRequestContext)
  const target = createMemo(() => ({
    feedKey: props.feedKey,
    feedId: imageScope.feedId,
    browserConnectionId: imageScope.browserConnectionId,
    revision: imageScope.revision,
    src: props.items.find(entry => entry.value.mark)?.value.mark?.src,
  }), { equals: isEqual })
  const [result, setResult] = createSignal<{ target: ReturnType<typeof target>, scale: number }>()
  createEffect(() => ({ target: target(), active: imageScope.active !== false }), ({ target: current, active }) => {
    if (!active || !current.src)
      return
    const controller = new AbortController()
    const settle = (scale: number): void => {
      if (!controller.signal.aborted)
        setResult({ target: current, scale })
    }
    const { src, feedKey, ...scope } = current
    void getSemanticImageScale(src, feedKey, { ...scope, signal: controller.signal }).then(settle, () => settle(1))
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
