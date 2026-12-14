import type { JSX } from "@solidjs/web"
import type { SemanticPicture } from "@/types/feed"
import { ProxiedImage } from "@newsnext/ui/components/proxied-image"
import { cn } from "@newsnext/ui/lib/utils"
import { createMemo, createSignal, useContext } from "solid-js"
import { FeedMarkScaleContext } from "./feed-mark-scale"

export function NewsItemMark(props: { picture: SemanticPicture, size?: "default" | "large" }): JSX.Element {
  const calibration = useContext(FeedMarkScaleContext)
  const [dimensions, setDimensions] = createSignal<{ src: string, ratio: number }>()
  const width = createMemo(() => {
    const known = dimensions()
    const ratio = known?.src === props.picture.src ? known.ratio : 1
    return `${(props.size === "large" ? 1.25 : 1) * Math.max(1, Math.min(3, ratio))}rem`
  })
  return (
    <span role={props.picture.label ? "img" : undefined} aria-label={props.picture.label} title={props.picture.label} style={{ width: width() }} class={cn("inline-block shrink-0 align-middle", props.size === "large" ? "size-5" : "size-4")}>
      <ProxiedImage
        src={props.picture.src}
        alt=""
        aria-hidden="true"
        loading="eager"
        fetchpriority="low"
        class="block size-full object-contain"
        style={{ transform: calibration.scale === 1 ? undefined : `scale(${calibration.scale})`, visibility: calibration.pending ? "hidden" : undefined }}
        onLoad={(event) => {
          const image = event.currentTarget
          if (image.naturalWidth > 0 && image.naturalHeight > 0)
            setDimensions({ src: props.picture.src, ratio: image.naturalWidth / image.naturalHeight })
        }}
      />
    </span>
  )
}
