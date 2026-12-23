import type { FeedTitle } from "@newsnext/sdk/models"
import type { ComponentProps, JSX } from "@solidjs/web"
import { popupOffset } from "@newsnext/ui/lib/popup-style"
import { Button, buttonClassName } from "@newsnext/ui/components/button"
import { HoverCard, HoverCardButton, HoverCardContent } from "@newsnext/ui/components/hover-card"
import { cn } from "@newsnext/ui/lib/utils"
import { createEffect, createMemo, createSignal, omit } from "solid-js"
import { FeedIcon } from "@/components/card-shell/feed-icon"
import { useI18n } from "@/hooks/use-i18n"
import { createCardPresentation } from "@/lib/feed/card-presentation"

export type CardDragHandleRef = (node: HTMLDivElement | null) => void
interface CardHeaderProps {
  avatarSeed?: string
  badge?: string
  desc?: string
  home?: string
  icon?: string
  appOwnedIcon?: boolean
  sourceTitle: string
  title?: string | FeedTitle
  heading?: JSX.Element
  actions: JSX.Element
  dragHandleRef?: CardDragHandleRef
}
const boundDragHandles = new WeakMap<CardDragHandleRef, HTMLDivElement>()
type CardHeaderActionButtonProps = Omit<ComponentProps<typeof Button>, "size" | "variant">
export function CardHeaderActionButton(props: CardHeaderActionButtonProps): JSX.Element {
  const rest = omit(props, "class")
  // Opacity-only hover: a filled surface here would read as a button, not a header action.
  return (<Button variant="ghost" size="icon" class={cn("size-auto gap-0 p-0 [&_svg:not([class*='size-'])]:size-[1.2em]", "border-0 text-lg opacity-50 hover:opacity-85 active:not-aria-[haspopup]:translate-y-0", props.class)} {...rest} />)
}
export function CardHeader(props: CardHeaderProps): JSX.Element {
  const [header, setHeader] = createSignal<HTMLDivElement>()
  createEffect(() => ({ ref: props.dragHandleRef, element: header() }), ({ ref, element }) => {
    if (!ref || !element)
      return
    boundDragHandles.set(ref, element)
    ref(element)
    return () => {
      // Flipped faces share a callback; an old face must not detach the newly active one.
      if (boundDragHandles.get(ref) === element) {
        boundDragHandles.delete(ref)
        ref(null)
      }
    }
  })
  const presentation = createMemo(() => createCardPresentation({ card: { title: typeof props.title === "string" ? [props.title] : props.title?.length ? props.title : [props.sourceTitle], icon: props.icon, badge: props.badge } }))
  const displayTitle = createMemo(() => presentation().header.name || props.sourceTitle)
  const headerTitle = createMemo(() => displayTitle() === props.sourceTitle ? props.sourceTitle : `${displayTitle()} · ${props.sourceTitle}`)
  const description = createMemo(() => props.desc?.trim())
  const isDraggable = createMemo(() => props.dragHandleRef !== undefined)
  const i18n = useI18n()
  return (
    <div
      ref={setHeader}
      data-card-header
      aria-label={isDraggable() ? i18n.t("dragToMoveCard", { title: headerTitle() }) : undefined}
      role={isDraggable() ? "group" : undefined}
      class={cn("flex min-h-(--control-compact) shrink-0 items-center gap-2 px-(--inset-panel) text-secondary-foreground", isDraggable() && "cursor-grab active:cursor-grabbing")}
    >
      <div class="flex min-w-0 flex-1 items-center gap-2">
        <HoverCard disabled={!description()}>
          <HoverCardButton
            data-card-drag-excluded
            data-card-icon
            aria-label={headerTitle()}
            aria-description={description() || undefined}
            class={buttonClassName({ variant: "ghost", size: "icon", class: cn("size-8 shrink-0 rounded-full transition-transform hover:scale-105", props.home ? "cursor-pointer" : "cursor-auto") })}
            title={description() ? undefined : props.sourceTitle}
            onClick={props.home ? () => window.open(props.home, "_blank") : undefined}
          >
            <FeedIcon avatarSeed={props.avatarSeed ?? props.sourceTitle} badge={presentation().header.badge} icon={presentation().header.icon} appOwnedIcon={props.appOwnedIcon} loading="eager" size="default" title={displayTitle()} />
          </HoverCardButton>
          {description() && (
            <HoverCardContent
              anchor={header()}
              side="bottom"
              sideOffset={popupOffset}
              collisionPadding={8}
              class="max-h-[min(20rem,var(--available-height,20rem))] w-(--anchor-width) max-w-[calc(100dvw-1rem)] wrap-anywhere"
            >
              <div class="font-semibold">{headerTitle()}</div>
              <p class="leading-relaxed whitespace-pre-wrap text-foreground/75">{description()}</p>
            </HoverCardContent>
          )}
        </HoverCard>
        {props.heading ?? (
          <div class="flex min-w-0 flex-1 items-center gap-2">
            <span class="min-w-0 truncate text-base font-bold">{displayTitle()}</span>
            {displayTitle() !== props.sourceTitle && (
              <span class="ml-auto max-w-[40%] shrink-0 truncate text-[0.8125rem] font-medium text-foreground/60">{props.sourceTitle}</span>
            )}
          </div>
        )}
      </div>
      <div data-card-drag-excluded class="flex shrink-0 cursor-auto items-center gap-1 text-[color:color-mix(in_srgb,var(--foreground)_70%,var(--color-theme-500))]" onClick={event => event.stopPropagation()}>
        {props.actions}
      </div>
    </div>
  )
}
