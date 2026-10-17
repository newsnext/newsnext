import { createContext, use, useEffect, useState } from "react"
import { cn } from "../lib/utils"

export const ImageProxyContext = createContext<((src: string, signal: AbortSignal) => Promise<Blob>) | undefined>(undefined)

export interface ProxiedImageProps extends Omit<React.ImgHTMLAttributes<HTMLImageElement>, "src"> {
  src: string
}

export function ProxiedImage(props: ProxiedImageProps): React.JSX.Element {
  return <ImageWithFallback key={props.src} {...props} />
}

function ImageWithFallback({ src, className, onLoad, onError, ...props }: ProxiedImageProps): React.JSX.Element {
  const [settled, setSettled] = useState(false)
  const [failed, setFailed] = useState(false)
  const [proxySrc, setProxySrc] = useState<string>()
  const loadProxyImage = use(ImageProxyContext)
  const imageSrc = proxySrc ?? src

  useEffect(() => {
    if (!failed || !loadProxyImage || !/^https?:\/\//i.test(src)) return
    const controller = new AbortController()
    let objectUrl: string | undefined
    void loadProxyImage(src, controller.signal).then((blob) => {
      if (controller.signal.aborted) return
      objectUrl = URL.createObjectURL(blob)
      setProxySrc(objectUrl)
    }).catch(() => {})
    return () => {
      controller.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [failed, loadProxyImage, src])

  return (
    <img
      referrerPolicy="no-referrer"
      alt=""
      src={imageSrc}
      loading="lazy"
      decoding="async"
      className={cn(
        "transition-opacity duration-200 motion-reduce:transition-none",
        settled ? "opacity-100" : "bg-muted opacity-60",
        className,
      )}
      onLoad={(event) => {
        setSettled(true)
        onLoad?.(event)
      }}
      onError={(event) => {
        if (!proxySrc && loadProxyImage) setFailed(true)
        setSettled(true)
        onError?.(event)
      }}
      {...props}
      srcSet={imageSrc === src ? props.srcSet : undefined}
    />
  )
}
