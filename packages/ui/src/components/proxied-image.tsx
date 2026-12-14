import type { ComponentProps, JSX } from "@solidjs/web"
import { cn } from "@newsnext/ui/lib/utils"
import { createEffect, omit } from "solid-js"
import { useProxiedImage } from "../hooks/use-proxied-image"

export interface ProxiedImageProps extends Omit<ComponentProps<"img">, "src" | "style" | "onLoad" | "onError"> {
  src: string
  appOwned?: boolean
  style?: JSX.CSSProperties
  onLoad?: JSX.EventHandler<HTMLImageElement, Event>
  onError?: JSX.EventHandler<HTMLImageElement, Event>
}
export function ProxiedImage(props: ProxiedImageProps) {
  let element: HTMLImageElement | undefined
  let proxyError: Event | undefined
  const image = useProxiedImage(() => props.src, {
    get appOwned() {
      return props.appOwned
    },
    onProxyError: () => {
      proxyError = new Event("error")
      element?.dispatchEvent(proxyError)
      proxyError = undefined
    },
  })
  createEffect(() => image.src, (src) => {
    if (src && element?.complete && element.naturalWidth > 0)
      image.onLoad()
  })
  return (
    <img
      {...omit(props, "ref", "src", "alt", "class", "style", "onLoad", "onError", "appOwned", "srcset", "loading", "decoding")}
      ref={[props.ref, (node) => {
        element = node
      }]}
      referrerpolicy="no-referrer"
      alt={image.loaded ? props.alt ?? "" : ""}
      src={image.src}
      loading={props.loading ?? "lazy"}
      decoding={props.decoding ?? "async"}
      class={cn(props.class)}
      onLoad={(event) => {
        image.onLoad()
        props.onLoad?.(event)
      }}
      onError={(event) => {
        if (event === proxyError || image.onError())
          props.onError?.(event)
      }}
      aria-label={props["aria-label"] ?? (props.alt || undefined)}
      style={{ ...props.style, visibility: image.loaded ? props.style?.visibility : "hidden" }}
      srcset={image.original ? props.srcset : undefined}
    />
  )
}
