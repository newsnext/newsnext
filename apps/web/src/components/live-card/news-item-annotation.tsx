import type { ReactNode } from "react"
import type { InformationPart } from "@/lib/feed-information"
import type { NewsItem, SemanticPicture } from "@/typings/feed"
import { ProxiedImage } from "@newsnext/ui/components/proxied-image"
import { cn } from "@newsnext/ui/lib/utils"
import { informationText } from "@/lib/feed-information"
import { NewsItemStats } from "./news-item-stats"

interface SemanticImageProps {
  picture: SemanticPicture
  className?: string
  scale?: number
  onImageStatusChange?: (feed: string, loaded: boolean) => void
}

export function SemanticImage({ picture, className, scale, onImageStatusChange }: SemanticImageProps): ReactNode {
  const { src, label } = picture

  return (
    <ProxiedImage
      src={src}
      alt={label ?? ""}
      fetchPriority="low"
      onLoad={() => onImageStatusChange?.(src, true)}
      onError={() => onImageStatusChange?.(src, false)}
      style={scale ? { transform: `scale(${scale})` } : undefined}
      className={cn("inline-block h-4 w-auto shrink-0 object-contain align-middle", className)}
    />
  )
}

interface NewsItemAnnotationProps extends Pick<SemanticImageProps, "onImageStatusChange">, Pick<NewsItem, "mark" | "stats"> {
  annotation?: InformationPart[]
  annotationSuffix?: ReactNode
  icon?: SemanticPicture
  markScale?: number
  className?: string
  truncate?: boolean
  size?: "default" | "large"
}

export function NewsItemAnnotation({
  mark,
  stats,
  annotation,
  annotationSuffix,
  icon,
  onImageStatusChange,
  markScale,
  className,
  truncate = true,
  size = "default",
}: NewsItemAnnotationProps): ReactNode {
  const annotationText = informationText(annotation)
  if (!icon && !mark && !annotationText && !annotationSuffix && !stats) return null

  return (
    <span className={cn("inline-flex max-w-full items-center gap-1 align-middle leading-none text-neutral-400/80", className)}>
      {icon && <SemanticImage picture={icon} onImageStatusChange={onImageStatusChange} className={cn("rounded", size === "large" && "h-5")} />}
      {mark && (
        <SemanticImage
          picture={mark}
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
      <NewsItemStats stats={stats} size={size} />
    </span>
  )
}
