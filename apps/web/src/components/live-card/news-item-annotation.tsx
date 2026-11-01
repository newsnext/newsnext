import type { JSX } from "@solidjs/web"
import type { InformationPart } from "@/lib/feed-information"
import type { NewsItem, SemanticPicture } from "@/typings/feed"
import { ProxiedImage } from "@newsnext/ui/components/proxied-image"
import { cn } from "@newsnext/ui/lib/utils"
import { createMemo, useContext } from "solid-js"
import { informationText } from "@/lib/feed-information"
import { FeedMarkScaleContext } from "./feed-mark-scale"
import { NewsItemStats } from "./news-item-stats"

interface SemanticImageProps {
  picture: SemanticPicture
  class?: string
  style?: JSX.CSSProperties
}
export function SemanticImage(props: SemanticImageProps): JSX.Element {
  // Rows are already virtualized and previews mount on first use. Load mounted
  // inline images immediately, including while their card enters the viewport.
  return (
    <span role={props.picture.label ? "img" : undefined} aria-label={props.picture.label} title={props.picture.label} class={cn("inline-block size-4 shrink-0 align-middle", props.class)}>
      <ProxiedImage src={props.picture.src} alt="" aria-hidden="true" loading="eager" fetchpriority="low" style={props.style} class="block size-full rounded-[inherit] object-contain" />
    </span>
  )
}
interface NewsItemAnnotationProps extends Pick<NewsItem, "mark" | "stats"> {
  annotation?: InformationPart[]
  annotationSuffix?: JSX.Element
  icon?: SemanticPicture
  class?: string
  truncate?: boolean
  size?: "default" | "large"
}
export function NewsItemAnnotation(props: NewsItemAnnotationProps): JSX.Element {
  const markScale = useContext(FeedMarkScaleContext)
  const annotationText = createMemo(() => informationText(props.annotation))
  return (
    <>
      {!props.icon && !props.mark && !annotationText() && !props.annotationSuffix && !props.stats
        ? null
        : (
            <span class={cn("inline-flex max-w-full items-center gap-1 align-middle leading-none text-neutral-400/80", props.class)}>
              {props.icon && <SemanticImage picture={props.icon} class={cn("rounded", (props.size ?? "default") === "large" && "size-5")} />}
              {props.mark && (<SemanticImage picture={props.mark} style={{ transform: markScale.scale === 1 ? undefined : `scale(${markScale.scale})`, visibility: markScale.pending ? "hidden" : undefined }} class={(props.size ?? "default") === "large" ? "size-5" : undefined} />)}
              {(annotationText() || props.annotationSuffix) && (
                <span class={cn("inline-flex min-w-0 self-center items-center", (props.size ?? "default") === "large" ? "h-5 text-sm leading-5" : "h-3.5 text-xs leading-3.5", props.truncate ?? true ? "max-w-80 truncate" : "whitespace-normal wrap-break-word")}>
                  {annotationText()}
                  {annotationText() && props.annotationSuffix && <span class="mx-1">·</span>}
                  {props.annotationSuffix}
                </span>
              )}
              <NewsItemStats stats={props.stats} size={props.size ?? "default"} />
            </span>
          )}
    </>
  )
}
