import type { JSX } from "@solidjs/web"
import type { InformationPart } from "@/lib/feed-information"
import type { NewsItem, SemanticPicture } from "@/typings/feed"
import { ProxiedImage } from "@newsnext/ui/components/proxied-image"
import { cn } from "@newsnext/ui/lib/utils"
import { createMemo } from "solid-js"
import { informationText } from "@/lib/feed-information"
import { NewsItemStats } from "./news-item-stats"

interface SemanticImageProps {
  picture: SemanticPicture
  class?: string
  scale?: number
  onImageStatusChange?: (feed: string, loaded: boolean) => void
}
export function SemanticImage(props: SemanticImageProps): JSX.Element {
  const picture = createMemo(() => props.picture)
  return (<ProxiedImage src={picture().src} alt={picture().label ?? ""} fetchpriority="low" onLoad={() => props.onImageStatusChange?.(picture().src, true)} onError={() => props.onImageStatusChange?.(picture().src, false)} style={props.scale ? { transform: `scale(${props.scale})` } : undefined} class={cn("inline-block h-4 w-auto shrink-0 object-contain align-middle", props.class)} />)
}
interface NewsItemAnnotationProps extends Pick<SemanticImageProps, "onImageStatusChange">, Pick<NewsItem, "mark" | "stats"> {
  annotation?: InformationPart[]
  annotationSuffix?: JSX.Element
  icon?: SemanticPicture
  markScale?: number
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
              {props.icon && <SemanticImage picture={props.icon} onImageStatusChange={props.onImageStatusChange} class={cn("rounded", (props.size ?? "default") === "large" && "h-5")} />}
              {props.mark && (<SemanticImage picture={props.mark} scale={props.markScale} class={(props.size ?? "default") === "large" ? "h-5" : undefined} />)}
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
