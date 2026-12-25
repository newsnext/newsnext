import type { Accessor } from "solid-js"
import { createContext, createEffect, createMemo, createSignal, useContext } from "solid-js"

export interface ImageProxyResult {
  blob: Blob
  browserDependent: boolean
}
interface ImageProxy {
  (src: string, signal: AbortSignal, feedId?: string, browserConnectionId?: string): Promise<ImageProxyResult>
  cached?: (src: string, feedId?: string, browserConnectionId?: string) => ImageProxyResult | undefined
}
export const ImageProxyContext = createContext<ImageProxy | null>(null)
export const ImageRequestContext = createContext<{ feedId?: string, browserConnectionId?: string, revision?: number, active?: boolean }>({})
interface ImageRequest {
  browserConnectionId?: string
  feedId?: string
  revision?: number
  source: string
}
interface ImageState extends ImageRequest {
  request: ImageRequest
  loaded: boolean
  originalFailed: boolean
  cacheFailed?: boolean
  pending: boolean
  browserDependent?: boolean
  proxySrc?: string
}
interface ProxiedImageOptions {
  appOwned?: boolean
  preload?: boolean
  onProxyError?: () => void
}
export function useProxiedImage(src: Accessor<string | undefined>, options: ProxiedImageOptions = {}) {
  const proxy = useContext(ImageProxyContext)
  const scope = useContext(ImageRequestContext)
  const source = createMemo(() => {
    const value = src()?.trim() ?? ""
    if (!proxy)
      return value
    const address = value.replace(/[\t\n\r]/g, "")
    try {
      const url = /^[\\/]{2}/.test(address) ? new URL(address, "https://newsnext.invalid") : new URL(address)
      return url.protocol === "http:" || url.protocol === "https:" ? url.href : value
    } catch {
      return value
    }
  })
  const [state, setState] = createSignal<ImageState>((previous) => {
    const current = { source: source(), feedId: options.appOwned ? undefined : scope.feedId, browserConnectionId: options.appOwned ? undefined : scope.browserConnectionId, revision: scope.revision }
    const sameSource = previous?.source === current.source && previous.feedId === current.feedId && previous.browserConnectionId === current.browserConnectionId
    if (sameSource && (previous.proxySrc ? previous.browserDependent === false : !previous.originalFailed || previous.pending))
      return { ...previous, ...current }
    const originalFailed = Boolean(sameSource && previous.originalFailed)
    return { ...current, request: current, loaded: false, originalFailed, pending: originalFailed }
  })
  const attempt = createMemo(() => {
    const { request, pending, loaded, originalFailed, proxySrc, cacheFailed } = state()
    const active = scope.active !== false
    const cached = active && !loaded && !originalFailed && !proxySrc && !cacheFailed
      ? proxy?.cached?.(request.source, request.feedId, request.browserConnectionId)
      : undefined
    return { request, pending, active, cached }
  }, {
    equals: (a, b) => a.request === b.request && a.pending === b.pending && a.active === b.active && a.cached === b.cached,
  })
  const originalSrc = createMemo(() => {
    const { originalFailed, loaded, source, proxySrc } = state()
    return !proxySrc && !originalFailed && (loaded || (attempt().active && !attempt().cached)) ? source : undefined
  })
  const imageSrc = createMemo(() => state().proxySrc ?? originalSrc())
  const onLoad = () => setState(current => current.proxySrc || (!current.originalFailed && current.source) ? { ...current, loaded: true } : current)
  const onError = () => {
    const { originalFailed, proxySrc, source, cacheFailed } = state()
    if (originalFailed && !proxySrc)
      return false
    // A cached response can fail to decode. Try the original once without revisiting that blob.
    if (proxySrc && !originalFailed) {
      setState(current => ({ ...current, loaded: false, proxySrc: undefined, browserDependent: undefined, cacheFailed: true }))
      return false
    }
    const fallback = Boolean(!proxySrc && !cacheFailed && proxy && /^https?:\/\//i.test(source))
    setState(current => ({ ...current, loaded: false, originalFailed: originalFailed || fallback, pending: fallback }))
    return !fallback
  }
  const applyProxyImage = ({ blob, browserDependent }: ImageProxyResult) => {
    const url = URL.createObjectURL(blob)
    setState(current => ({ ...current, proxySrc: url, browserDependent, pending: false }))
  }
  // A completed blob belongs to the image, independently of request activity.
  createEffect(() => state().proxySrc, url => () => {
    if (url)
      URL.revokeObjectURL(url)
  })
  createEffect(attempt, ({ request: { source, feedId, browserConnectionId, revision }, pending, active, cached }) => {
    if (cached)
      return applyProxyImage(cached)
    if (!active || !pending || !proxy)
      return
    const controller = new AbortController()
    const retryForCurrentBrowser = (): boolean => {
      if (revision === scope.revision)
        return false
      setState(current => ({ ...current, request: { source: current.source, feedId: current.feedId, browserConnectionId: current.browserConnectionId, revision: current.revision }, pending: true }))
      return true
    }
    void proxy(source, controller.signal, feedId, browserConnectionId).then((result) => {
      if (controller.signal.aborted)
        return
      if (result.browserDependent && retryForCurrentBrowser())
        return
      applyProxyImage(result)
    }).catch(() => {
      if (controller.signal.aborted || retryForCurrentBrowser())
        return
      setState(current => ({ ...current, pending: false }))
      options.onProxyError?.()
    })
    return () => controller.abort()
  })
  createEffect(() => ({ preload: options.preload, src: imageSrc(), active: scope.active !== false }), ({ preload, src, active }) => {
    if (!active || !preload || !src)
      return
    const image = new Image()
    image.referrerPolicy = "no-referrer"
    image.onload = onLoad
    image.onerror = onError
    image.src = src
    return () => {
      image.onload = null
      image.onerror = null
      image.removeAttribute("src")
    }
  })
  return { get src() {
    return imageSrc() || undefined
  }, get original() {
    return Boolean(originalSrc())
  }, get loaded() {
    return state().loaded
  }, onLoad, onError }
}
