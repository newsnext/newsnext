import type { ElementEventBasePayload } from "@atlaskit/pragmatic-drag-and-drop/element/adapter"
import type { Accessor } from "solid-js"
import type { HeaderNotification } from "../notification"
import type { TitleIslandFeature } from "./feature"
import { combine } from "@atlaskit/pragmatic-drag-and-drop/combine"
import { dropTargetForElements, monitorForElements } from "@atlaskit/pragmatic-drag-and-drop/element/adapter"
import { createEffect, createMemo, createSignal } from "solid-js"
import { useI18n } from "@/hooks/use-i18n"
import { actions } from "@/lib/actions"
import { isDropWithin } from "@/lib/board/drop-target"
import { getSortableRemovalTarget } from "@/lib/board/sortable-data"
import { deleteLiveCard as storeDeleteLiveCard } from "@/store/board"
import { IslandNotification } from "../island-notification"
import { HEADER_NOTIFICATION_DURATION, HEADER_NOTIFICATION_HEIGHT, HEADER_NOTIFICATION_WIDTH } from "../notification"
import { TITLE_ISLAND_FEATURE_PRIORITY } from "./feature"
import { ThemeFeature } from "./theme"
import { TrashIcon } from "./trash-icon"

export function useThemeFeature(): {
  feature: TitleIslandFeature | null
  open: () => void
} {
  const [isOpen, setIsOpen] = createSignal(false)
  return {
    get feature() {
      return isOpen()
        ? {
            blockOutsideInteraction: true,
            content: <ThemeFeature />,
            height: 110,
            id: "board-theme",
            onDismiss: () => setIsOpen(false),
            priority: TITLE_ISLAND_FEATURE_PRIORITY.panel,
            width: 270,
          }
        : null
    },
    open: () => setIsOpen(true),
  }
}
export function useNotificationFeature(notification: Accessor<HeaderNotification | null>, onDismiss: () => void): Accessor<TitleIslandFeature | null> {
  const [lastNotification] = createSignal<HeaderNotification | null>(previous => notification() ?? previous ?? null)
  createEffect(() => notification(), (value) => {
    if (!value)
      return
    const timer = window.setTimeout(onDismiss, HEADER_NOTIFICATION_DURATION)
    return () => window.clearTimeout(timer)
  })
  return createMemo(() => notification() ? { content: <IslandNotification notification={lastNotification()!} />, height: HEADER_NOTIFICATION_HEIGHT, id: "notification", onDismiss, priority: TITLE_ISLAND_FEATURE_PRIORITY.notification, width: HEADER_NOTIFICATION_WIDTH } : null)
}
export function useTrashFeature(surfaceRef: {
  current: HTMLDivElement | null
}): Accessor<TitleIslandFeature | null> {
  const i18n = useI18n()
  const [isDragging, setIsDragging] = createSignal(false)
  const [isOverTrash, setIsOverTrash] = createSignal(false)
  const deleteLiveCard = storeDeleteLiveCard
  const deleteDraggedCard = async (event: ElementEventBasePayload) => {
    const target = getSortableRemovalTarget(event.source.data)
    if (!target)
      return
    try {
      if (target.kind === "widget") {
        await actions.liveWidget.delete({ liveWidgetId: target.liveWidgetId })
      } else {
        await deleteLiveCard(target.cardId)
      }
    } catch (error) {
      console.error("Failed to delete dropped card", error)
    }
  }
  createEffect(() => [surfaceRef] as const, ([currentSurfaceRef]) => {
    const surface = currentSurfaceRef.current
    if (!surface)
      return
    return combine(monitorForElements({
      canMonitor: event => getSortableRemovalTarget(event.source.data) !== undefined,
      onDragStart: () => setIsDragging(true),
      onDrag: (event) => {
        const dragInput = event.location.current.input
        const rect = surface.getBoundingClientRect()
        setIsOverTrash(dragInput.clientX >= rect.left
          && dragInput.clientX <= rect.right
          && dragInput.clientY >= rect.top
          && dragInput.clientY <= rect.bottom)
      },
      onDrop: (args) => {
        const shouldDelete = isDropWithin(args, surface)
        setIsDragging(false)
        setIsOverTrash(false)
        if (shouldDelete)
          void deleteDraggedCard(args)
      },
    }), dropTargetForElements({
      element: surface,
      canDrop: event => getSortableRemovalTarget(event.source.data) !== undefined,
      getDropEffect: () => "move",
    }))
  })
  return createMemo(() => isDragging()
    ? {
        get content() {
          return (
            <div class="flex size-full items-center justify-center gap-2.5 text-red-600 dark:text-red-400" aria-label={isOverTrash() ? i18n.t("releaseToDelete") : i18n.t("dropToDelete")}>
              <TrashIcon active={isOverTrash()} />
              <span class="text-sm font-semibold">
                {isOverTrash() ? i18n.t("releaseToDelete") : i18n.t("dropToDelete")}
              </span>
            </div>
          )
        },
        height: 72,
        id: "card-trash",
        priority: TITLE_ISLAND_FEATURE_PRIORITY.interaction,
        get surfaceClassName() {
          return isOverTrash()
            ? "bg-red-500/24! text-red-700! shadow-[inset_0_0_0_2px_color-mix(in_oklab,var(--color-red-500)_60%,transparent)] dark:text-red-300!"
            : "bg-red-500/14! text-red-700! dark:text-red-300!"
        },
        width: 190,
      }
    : null)
}
