import { useRef } from "react"
import { useProxiedImage } from "../hooks/use-proxied-image"
import { cn } from "../lib/utils"

export interface ProxiedImageProps extends Omit<React.ImgHTMLAttributes<HTMLImageElement>, "src"> {
  src: string
}

export function ProxiedImage({ src, alt = "", className, style, onLoad, onError, ...props }: ProxiedImageProps): React.JSX.Element {
  const originalErrorRef = useRef<React.SyntheticEvent<HTMLImageElement>>(null)
  const image = useProxiedImage(src, {
    onProxyError: () => {
      if (originalErrorRef.current) onError?.(originalErrorRef.current)
    },
  })

  return (
    <img
      referrerPolicy="no-referrer"
      // Hidden fallback text must not determine the unloaded image's width.
      alt={image.loaded ? alt : ""}
      src={image.src}
      loading="lazy"
      decoding="async"
      className={cn(
        "transition-opacity duration-200 motion-reduce:transition-none",
        image.loaded ? "opacity-100" : "opacity-0",
        className,
      )}
      onLoad={(event) => {
        originalErrorRef.current = null
        image.onLoad()
        onLoad?.(event)
      }}
      onError={(event) => {
        originalErrorRef.current = event
        if (image.onError()) onError?.(event)
      }}
      {...props}
      aria-label={props["aria-label"] ?? (alt || undefined)}
      style={{ ...style, visibility: image.loaded ? style?.visibility : "hidden" }}
      srcSet={image.src === src ? props.srcSet : undefined}
    />
  )
}
