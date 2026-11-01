import type { Accessor } from "solid-js"
import { createContext, createEffect, createMemo, createStore, useContext } from "solid-js"

export const ImageProxyContext = createContext<((src: string, signal: AbortSignal) => Promise<Blob>) | null>(null)
interface ImageState {
  source: string
  loaded: boolean
  failed: boolean
  proxySrc?: string
}
interface ProxiedImageOptions {
  preload?: boolean
  onProxyError?: () => void
}
export function useProxiedImage(src: Accessor<string | undefined>, options: ProxiedImageOptions = {}) {
  const proxy = useContext(ImageProxyContext)
  const source = createMemo(() => src() ?? "")
  const [state, setState] = createStore<ImageState>(() => ({ source: source(), loaded: false, failed: false }))
  const imageSrc = createMemo(() => state.proxySrc ?? state.source)
  const loaded = () => state.loaded
  const onLoad = () => setState((d) => {
    d.loaded = true
  })
  const onError = () => {
    setState((d) => {
      d.loaded = false
      d.failed = true
    })
    return Boolean(state.proxySrc || !proxy || !/^https?:\/\//i.test(source()))
  }
  createEffect(() => ({ source: state.source, failed: state.failed }), ({ source, failed }) => {
    if (!failed || !proxy || !/^https?:\/\//i.test(source))
      return
    const controller = new AbortController()
    let url: string | undefined
    void proxy(source, controller.signal).then((blob) => {
      if (controller.signal.aborted)
        return
      url = URL.createObjectURL(blob)
      setState((d) => {
        if (d.source === source)
          d.proxySrc = url
      })
    }).catch(() => {
      if (!controller.signal.aborted)
        options.onProxyError?.()
    })
    return () => {
      controller.abort()
      if (url)
        URL.revokeObjectURL(url)
    }
  })
  createEffect(() => ({ preload: options.preload, src: imageSrc() }), ({ preload, src }) => {
    if (!preload || !src)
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
    return loaded()
  }, onLoad, onError }
}
