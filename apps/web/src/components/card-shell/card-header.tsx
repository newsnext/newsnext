import type { SourceTextPart } from "@newsnext/sdk/models"
import type { ComponentProps, ReactNode } from "react"
import { sourceText } from "@newsnext/sdk/models"
import { Button } from "@newsnext/ui/components/button"
import { cn } from "@newsnext/ui/lib/utils"
import { SourceIcon } from "@/components/card-shell/source-icon"
import { useI18n } from "@/hooks/use-i18n"

export type CardDragHandleRef = (node: HTMLDivElement | null) => void

interface CardHeaderProps {
  avatarSeed?: string
  badge?: string
  desc?: string
  home?: string
  icon?: string
  providerTitle: string
  title?: string
  titleParts?: SourceTextPart[]
  actions: ReactNode
  dragHandleRef?: CardDragHandleRef
}

type CardHeaderActionButtonProps = Omit<ComponentProps<typeof Button>, "size" | "variant">

export function CardHeaderActionButton({ className, ...props }: CardHeaderActionButtonProps): React.JSX.Element {
  // Opacity-only hover: a filled surface here would read as a button, not a header action.
  return (
    <Button
      variant="transparent"
      size="icon-fit"
      className={cn("border-0 text-lg opacity-50 hover:opacity-85 active:not-aria-[haspopup]:translate-y-0", className)}
      {...props}
    />
  )
}

export function CardHeader({
  avatarSeed,
  badge,
  desc,
  home,
  icon,
  providerTitle,
  title,
  titleParts,
  actions,
  dragHandleRef,
}: CardHeaderProps): React.JSX.Element {
  const displayTitle = title || providerTitle
  const isDraggable = dragHandleRef !== undefined
  const { t } = useI18n()
  return (
    <div
      ref={dragHandleRef}
      data-card-header
      aria-label={isDraggable ? t("dragToMoveCard", { title: displayTitle }) : undefined}
      role={isDraggable ? "group" : undefined}
      className={cn("mx-1 mb-2 flex min-h-8 shrink-0 items-center justify-between gap-2", isDraggable && "cursor-grab active:cursor-grabbing")}
    >
      <div className="ml-1 flex min-w-0 flex-1 items-center gap-2.5">
        <Button
          data-card-drag-excluded
          type="button"
          variant="transparent"
          size="icon-sm"
          className="shrink-0 cursor-auto rounded-full transition-transform hover:scale-105"
          title={providerTitle}
          onClick={home ? () => window.open(home, "_blank") : undefined}
        >
          <SourceIcon avatarSeed={avatarSeed ?? providerTitle} badge={badge} icon={icon} size="default" title={displayTitle} />
        </Button>
        <span title={desc} className="min-w-0 flex-1 truncate text-base font-bold">{sourceText(titleParts?.length ? titleParts : displayTitle)}</span>
      </div>
      <div data-card-drag-excluded className="flex shrink-0 cursor-auto items-center gap-1 text-theme-400" onClick={event => event.stopPropagation()}>
        {actions}
      </div>
    </div>
  )
}
