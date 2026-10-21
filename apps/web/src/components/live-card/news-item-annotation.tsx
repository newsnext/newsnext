import type { SourceText, SourceTextPart } from "@newsnext/sdk/models"
import type { ReactNode } from "react"
import type { NewsItem, SemanticPicture } from "@/typings/source"
import { omitSourceText, sourceText } from "@newsnext/sdk/models"
import { ProxiedImage } from "@newsnext/ui/components/proxied-image"
import { cn } from "@newsnext/ui/lib/utils"
import { use } from "react"
import { LiveCardIdentityContext } from "./live-card-identity-context"
import { NewsItemStats } from "./news-item-stats"

export function SemanticImage({ picture, className, scale }: {
  picture: SemanticPicture
  className?: string
  scale?: number
}): ReactNode {
  const { src, label } = picture

  return (
    <ProxiedImage
      src={src}
      alt={label ?? ""}
      fetchPriority="low"
      style={scale ? { transform: `scale(${scale})` } : undefined}
      className={cn("inline-block h-4 w-auto shrink-0 object-contain align-middle", className)}
    />
  )
}

interface NewsItemAnnotationProps {
  item: NewsItem
  annotation?: SourceText
  annotationSuffix?: ReactNode
  represented?: SourceTextPart[]
  markScale?: number
  className?: string
  truncate?: boolean
  size?: "default" | "large"
}

export function NewsItemAnnotation({
  item,
  annotation: renderedAnnotation,
  annotationSuffix,
  represented,
  markScale,
  className,
  truncate = true,
  size = "default",
}: NewsItemAnnotationProps): ReactNode {
  const identity = use(LiveCardIdentityContext)
  const annotation = omitSourceText(renderedAnnotation ?? [], represented ?? identity?.titleParts ?? [])
  const annotationText = sourceText(annotation)
  if (!item.mark && !annotationText && !annotationSuffix && !item.stats) return null

  return (
    <span className={cn("inline-flex max-w-full items-center gap-1 align-middle leading-none text-neutral-400/80", className)}>
      {item.mark && (
        <SemanticImage
          picture={item.mark}
          scale={markScale}
          className={size === "large" ? "h-5" : undefined}
        />
      )}
      {(annotationText || annotationSuffix) && (
        <span className={cn(
          "inline-flex min-w-0 self-center items-center",
          size === "large" ? "h-5 text-sm leading-5" : "h-3.5 text-xs leading-3.5",
          truncate ? "max-w-80 truncate" : "whitespace-normal wrap-break-word",
        )}
        >
          {annotationText}
          {annotationText && annotationSuffix && <span className="mx-1">·</span>}
          {annotationSuffix}
        </span>
      )}
      <NewsItemStats item={item} size={size} />
    </span>
  )
}
