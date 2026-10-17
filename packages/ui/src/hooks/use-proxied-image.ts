import { createContext, use, useCallback, useEffect, useEffectEvent, useState } from "react"

export const ImageProxyContext = createContext<((src: string, signal: AbortSignal) => Promise<Blob>) | undefined>(undefined)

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

export function useProxiedImage(src: string | undefined, { preload = false, onProxyError }: ProxiedImageOptions = {}) {
  const source = src ?? ""
  const [storedState, setStoredState] = useState<ImageState>({ source, loaded: false, failed: false })
  let state = storedState
  if (state.source !== source) {
    state = { source, loaded: false, failed: false }
    setStoredState(state)
  }
  const loadProxyImage = use(ImageProxyContext)
  const imageSrc = state.proxySrc ?? source
  const canProxy = Boolean(loadProxyImage && /^https?:\/\//i.test(source))
  const notifyProxyError = useEffectEvent(() => onProxyError?.())

  const onLoad = useCallback(() => {
    setStoredState(previous => previous.source === source ? { ...previous, loaded: true } : previous)
  }, [source])

  // A recoverable original-image error starts the proxy without notifying consumers.
  const onError = useCallback(() => {
    setStoredState(previous => previous.source === source ? { ...previous, loaded: false, failed: true } : previous)
    return Boolean(state.proxySrc || !canProxy)
  }, [source, state.proxySrc, canProxy])

  useEffect(() => {
    if (!state.failed || !loadProxyImage || !canProxy) return
    const controller = new AbortController()
    let objectUrl: string | undefined
    void loadProxyImage(source, controller.signal).then((blob) => {
      if (controller.signal.aborted) return
      objectUrl = URL.createObjectURL(blob)
      setStoredState(previous => previous.source === source ? { ...previous, proxySrc: objectUrl } : previous)
    }).catch(() => {
      if (!controller.signal.aborted) notifyProxyError()
    })
    return () => {
      controller.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [state.failed, loadProxyImage, canProxy, source])

  useEffect(() => {
    if (!preload || !imageSrc) return
    const image = new Image()
    image.referrerPolicy = "no-referrer"
    image.onload = onLoad
    image.onerror = onError
    image.src = imageSrc
    return () => {
      image.onload = null
      image.onerror = null
      image.removeAttribute("src")
    }
  }, [preload, imageSrc, onLoad, onError])

  return { src: imageSrc || undefined, loaded: state.loaded, onLoad, onError }
}
