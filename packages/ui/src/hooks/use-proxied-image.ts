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
  failed: boolean
  pending: boolean
  browserDependent?: boolean
  proxySrc?: string
}
interface ProxiedImageOptions {
  preload?: boolean
  onProxyError?: () => void
}
export function useProxiedImage(src: Accessor<string | undefined>, options: ProxiedImageOptions = {}) {
  const proxy = useContext(ImageProxyContext)
  const scope = useContext(ImageRequestContext)
  const source = createMemo(() => src() ?? "")
  const [state, setState] = createSignal<ImageState>((previous) => {
    const current = { source: source(), feedId: scope.feedId, revision: scope.revision }
    const sameSource = previous?.source === current.source && previous.feedId === current.feedId
    if (sameSource && (previous.pending || (previous.proxySrc && previous.browserDependent === false)))
      return { ...previous, ...current }
    const failed = Boolean(sameSource && previous.failed)
    return { ...current, request: current, loaded: Boolean(sameSource && !failed && previous.loaded), failed, pending: failed }
  })
  const imageSrc = createMemo(() => state().proxySrc ?? state().source)
  const onLoad = () => setState(current => ({ ...current, loaded: true }))
  const onError = () => {
    const terminal = Boolean(state().proxySrc || !proxy || !/^https?:\/\//i.test(source()))
    setState(current => ({ ...current, loaded: false, failed: true, pending: !terminal }))
    return terminal
  }
  const attempt = createMemo(() => ({ request: state().request, failed: state().failed, resolved: Boolean(state().proxySrc), active: scope.active !== false }), {
    equals: (a, b) => a.request === b.request && a.failed === b.failed && a.resolved === b.resolved && a.active === b.active,
  })
  // A completed blob belongs to the image, independently of request activity.
  createEffect(() => state().proxySrc, url => () => {
    if (url)
      URL.revokeObjectURL(url)
  })
  createEffect(attempt, ({ request: { source, feedId, revision }, failed, resolved, active }) => {
    if (!active || resolved || !failed || !proxy || !/^https?:\/\//i.test(source))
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
  }, get loaded() {
    return state().loaded
  }, onLoad, onError }
}
