import type { JSX } from "@solidjs/web"
import type { InlinePicture } from "@/lib/feed/card-presentation"
import type { InformationPart } from "@/lib/feed/information"
import type { NewsItem } from "@/types/feed"
import { ProxiedImage } from "@newsnext/ui/components/proxied-image"
import { cn } from "@newsnext/ui/lib/utils"
import { createMemo } from "solid-js"
import { informationText } from "@/lib/feed/information"
import { NewsItemMark } from "./news-item-mark"
import { NewsItemStats } from "./news-item-stats"

interface SemanticImageProps {
  picture: InlinePicture
  class?: string
  size?: "default" | "large"
}
export function SemanticImage(props: SemanticImageProps): JSX.Element {
  // Low priority can queue even disk-cached icons behind slow Feed refreshes.
  return (
    <span role={props.picture.label ? "img" : undefined} aria-label={props.picture.label} title={props.picture.label} class={cn("inline-block shrink-0 align-middle", props.size === "large" ? "size-5" : "size-4", props.class)}>
      <ProxiedImage src={props.picture.src} alt="" aria-hidden="true" loading="eager" fetchpriority={props.picture.kind === "entity" ? "high" : "low"} class="block size-full rounded-[inherit] object-contain" />
    </span>
  )
}
interface NewsItemAnnotationProps extends Pick<NewsItem, "mark" | "stats"> {
  annotation?: InformationPart[]
  annotationSuffix?: JSX.Element
  icon?: InlinePicture
  class?: string
  truncate?: boolean
  size?: "default" | "large"
}
export function NewsItemAnnotation(props: NewsItemAnnotationProps): JSX.Element {
  const annotationText = createMemo(() => informationText(props.annotation))
  return (
    <>
      {!props.icon && !props.mark && !annotationText() && !props.annotationSuffix && !props.stats
        ? null
        : (
            <span class={cn("inline-flex max-w-full items-center gap-1 align-middle leading-none text-neutral-400/80", props.class)}>
              {props.icon && <SemanticImage picture={props.icon} class="rounded" size={props.size} />}
              {props.mark && <NewsItemMark picture={props.mark} size={props.size} />}
              {(annotationText() || props.annotationSuffix) && (
                <span class={cn("min-w-0", props.size === "large" ? "text-sm leading-5" : "text-xs leading-3.5", props.truncate !== false ? "max-w-80 truncate" : "whitespace-normal wrap-anywhere")}>
                  {annotationText()}
                  {annotationText() && props.annotationSuffix && <span class="mx-1">·</span>}
                  {props.annotationSuffix}
                </span>
              )}
              <NewsItemStats stats={props.stats} size={props.size} />
            </span>
          )}
    </>
  )
}
