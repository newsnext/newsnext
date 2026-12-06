import type { Accessor } from "solid-js"
import { createContext, createEffect, createMemo, createSignal, useContext } from "solid-js"

export interface ImageProxyResult {
  blob: Blob
  browserDependent: boolean
}
export const ImageProxyContext = createContext<((src: string, signal: AbortSignal, feedId?: string) => Promise<ImageProxyResult>) | null>(null)
export const ImageRequestContext = createContext<{ feedId?: string, revision?: number, active?: boolean }>({})
interface ImageRequest {
  feedId?: string
  revision?: number
  source: string
}
interface ImageState extends ImageRequest {
  request: ImageRequest
  loaded: boolean
  originalFailed: boolean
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
    const current = { source: source(), feedId: options.appOwned ? undefined : scope.feedId, revision: scope.revision }
    const sameSource = previous?.source === current.source && previous.feedId === current.feedId
    if (sameSource && (!previous.originalFailed || previous.pending || (previous.proxySrc && previous.browserDependent === false)))
      return { ...previous, ...current }
    const originalFailed = Boolean(sameSource && previous.originalFailed)
    return { ...current, request: current, loaded: false, originalFailed, pending: originalFailed }
  })
  const originalSrc = createMemo(() => {
    const { originalFailed, loaded, source } = state()
    return !originalFailed && (loaded || scope.active !== false) ? source : undefined
  })
  const imageSrc = createMemo(() => state().proxySrc ?? originalSrc())
  const onLoad = () => setState(current => current.proxySrc || (!current.originalFailed && current.source) ? { ...current, loaded: true } : current)
  const onError = () => {
    const { originalFailed, proxySrc, source } = state()
    if (originalFailed && !proxySrc)
      return false
    const fallback = Boolean(!proxySrc && proxy && /^https?:\/\//i.test(source))
    setState(current => ({ ...current, loaded: false, originalFailed: originalFailed || fallback, pending: fallback }))
    return !fallback
  }
  const attempt = createMemo(() => ({ request: state().request, pending: state().pending, active: scope.active !== false }), {
    equals: (a, b) => a.request === b.request && a.pending === b.pending && a.active === b.active,
  })
  // A completed blob belongs to the image, independently of request activity.
  createEffect(() => state().proxySrc, url => () => {
    if (url)
      URL.revokeObjectURL(url)
  })
  createEffect(attempt, ({ request: { source, feedId, revision }, pending, active }) => {
    if (!active || !pending || !proxy)
      return
    const controller = new AbortController()
    const retryForCurrentBrowser = (): boolean => {
      if (revision === scope.revision)
        return false
      setState(current => ({ ...current, request: { source: current.source, feedId: current.feedId, revision: current.revision }, pending: true }))
      return true
    }
    void proxy(source, controller.signal, feedId).then(({ blob, browserDependent }) => {
      if (controller.signal.aborted)
        return
      if (browserDependent && retryForCurrentBrowser())
        return
      const url = URL.createObjectURL(blob)
      setState(current => ({ ...current, proxySrc: url, browserDependent, pending: false }))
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
