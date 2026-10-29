import type { ReactNode } from "react"
import type { Board } from "@/lib/board"
import type { LiveCardViewModel } from "@/typings/feed"
import { feedText } from "@newsnext/sdk/models"
import { Button } from "@newsnext/ui/components/button"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@newsnext/ui/components/command"
import {
  ContentDialogContent,
  Dialog,
  DialogDescription,
  DialogTitle,
} from "@newsnext/ui/components/dialog"
import { SquircleBox } from "@newsnext/ui/components/squircle"
import { cn } from "@newsnext/ui/lib/utils"
import { formatForDisplay, useHotkey } from "@tanstack/react-hotkeys"
import { useQueries } from "@tanstack/react-query"
import { useAtomValue } from "jotai"
import { useMemo, useState } from "react"
import { FeedIcon } from "@/components/card-shell/feed-icon"
import {
  getLiveCardSnapshotMetadataQueryOptions,
} from "@/hooks/feed-query"
import { DndContext } from "@/hooks/use-dnd-context"
import { useFeedDescriptorMap } from "@/hooks/use-feed-descriptor"
import { useFeedIcon } from "@/hooks/use-feed-icon"
import { useI18n } from "@/hooks/use-i18n"
import { createCardPresentation } from "@/lib/card-presentation"
import {
  applyFeedMetadata,
  buildLiveCards,
} from "@/lib/feed"
import { DEFAULT_SHORTCUT_SETTINGS, SHORTCUT_DEFINITIONS } from "@/lib/settings"
import { boardsAtom, liveCardsAtom } from "@/store/board"
import { shortcutSettingsAtom } from "@/store/settings"
import { PhMagnifyingGlass } from "../icons/ph"
import { SortableLiveCard } from "../live-card/draggable-live-card"

interface SearchGroup {
  id: string
  name: string
  items: LiveCardViewModel[]
}

function groupSearchItems(
  liveCards: LiveCardViewModel[],
  boards: Board[],
): SearchGroup[] {
  const itemsByBoardId = new Map<string, LiveCardViewModel[]>()
  liveCards.forEach((liveCard) => {
    for (const board of boards) {
      if (board.nowLayer.liveCards.some(card => card.cardId === liveCard.id)) {
        const items = itemsByBoardId.get(board.id) ?? []
        items.push({ ...liveCard, boardId: board.id })
        itemsByBoardId.set(board.id, items)
      }
    }
  })

  return boards.flatMap((board) => {
    const items = itemsByBoardId.get(board.id)
    return items?.length
      ? [{ id: board.id, name: board.name, items }]
      : []
  })
}

function SearchLiveCardIcon({ liveCard }: { liveCard: LiveCardViewModel }): ReactNode {
  const icon = useFeedIcon(liveCard)
  const { header } = createCardPresentation({ card: { title: liveCard.metadata.title?.length ? liveCard.metadata.title : [liveCard.source.title], collection: liveCard.feedMetadata, icon, badge: liveCard.metadata.badge } })

  return (
    <FeedIcon
      badge={header.badge}
      className="shrink-0"
      color={liveCard.source.color}
      icon={header.icon}
      size="sm"
      title={header.name}
    />
  )
}

export function SearchDialog(): ReactNode {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const shortcuts = useAtomValue(shortcutSettingsAtom)

  useHotkey(
    shortcuts.search ?? DEFAULT_SHORTCUT_SETTINGS.search,
    () => setOpen(prev => !prev),
    {
      enabled: shortcuts.search !== null,
      meta: {
        name: SHORTCUT_DEFINITIONS.search.label,
        description: SHORTCUT_DEFINITIONS.search.description,
      },
      requireReset: true,
    },
  )

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="island-pill size-10"
        title={shortcuts.search ? `${t("search")} (${formatForDisplay(shortcuts.search)})` : t("search")}
        onClick={() => setOpen(true)}
      >
        <PhMagnifyingGlass className="size-5" />
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        {open && <SearchDialogContent />}
      </Dialog>
    </>
  )
}

function SearchDialogContent(): ReactNode {
  const boards = useAtomValue(boardsAtom)
  const savedCards = useAtomValue(liveCardsAtom)
  const feedIds = useMemo(
    () => [...new Set(savedCards.map(card => card.feedId))],
    [savedCards],
  )
  const { descriptors, isPending: isDescriptorPending } = useFeedDescriptorMap(feedIds)

  const liveCards = useMemo<LiveCardViewModel[]>(() => {
    return buildLiveCards({
      feeds: [...descriptors.values()],
      liveCards: savedCards,
      boardId: null,
    })
  }, [descriptors, savedCards])

  // Snapshot reads recover the last successful presentation without refreshing cards.
  const loaderMetadata = useQueries({
    queries: liveCards.map(liveCard => getLiveCardSnapshotMetadataQueryOptions(liveCard.id)),
    combine: results => ({
      metadata: results.map(result => result.data),
      isPending: results.some(result => result.isPending),
    }),
  })

  const resolvedLiveCards = useMemo(
    () => liveCards.map((liveCard, index) => (
      applyFeedMetadata(liveCard, loaderMetadata.metadata[index])
    )),
    [liveCards, loaderMetadata.metadata],
  )

  const searchGroups = useMemo(
    () => groupSearchItems(resolvedLiveCards, boards),
    [boards, resolvedLiveCards],
  )

  // Open with the saved presentation instead of flashing placeholder titles first.
  if (isDescriptorPending || loaderMetadata.isPending) return null

  return (
    <SearchModalContent groups={searchGroups} />
  )
}

export function SearchModalContent({
  groups,
}: {
  groups: SearchGroup[]
}): ReactNode {
  const { t } = useI18n()
  const [activeValue, setActiveValue] = useState<string>()
  const [isDragging, setIsDragging] = useState(false)
  const itemsByValue = useMemo(() => new Map<string, LiveCardViewModel>(
    groups.flatMap(group => group.items.map(liveCard => [
      `${group.id}:${liveCard.id}`,
      liveCard,
    ] as const)),
  ), [groups])
  const activeLiveCard = activeValue ? itemsByValue.get(activeValue) : undefined

  return (
    <ContentDialogContent
      // Native corner clipping can drop descendant paint while the preview mounts.
      nativeCorners={false}
      className={cn(
        "h-129 data-open:animate-none data-closed:animate-none sm:max-w-[51rem]",
        isDragging && "pointer-events-none opacity-0",
      )}
      overlayClassName={cn(
        "transition-none data-open:animate-none data-closed:animate-none data-starting-style:opacity-100 data-ending-style:opacity-100",
        isDragging && "pointer-events-none opacity-0 data-starting-style:opacity-0 data-ending-style:opacity-0",
      )}
      surfaceClassName="p-0"
    >
      <DialogTitle className="sr-only">{t("searchLiveCards")}</DialogTitle>
      <DialogDescription className="sr-only">
        {t("searchDescription")}
      </DialogDescription>

      <SquircleBox
        radius="2xl"
        className="grid min-h-0 grid-cols-[25rem_26rem]"
      >
        <Command
          className="min-w-0 rounded-none bg-transparent p-0"
          onValueChange={setActiveValue}
        >
          <CommandInput
            autoFocus
            aria-label={t("searchLiveCards")}
            placeholder={t("searchPlaceholder")}
            wrapperClassName="p-0"
            inputGroupClassName="h-12 rounded-none border-0 border-b border-foreground/5 bg-transparent px-1 shadow-none transition-none has-[[data-slot=input-group-control]:focus-visible]:border-foreground/15 has-[[data-slot=input-group-control]:focus-visible]:ring-0"
            className="text-sm placeholder:text-foreground/40"
          />
          <CommandList className="min-h-0 max-h-none flex-1 p-2">
            <CommandEmpty className="flex h-full min-h-32 flex-col items-center justify-center gap-1 px-6 text-center">
              <span className="font-medium text-foreground">{t("noLiveCardsFound")}</span>
              <span className="text-xs text-muted-foreground">{t("trySearch")}</span>
            </CommandEmpty>
            {groups.map(group => (
              <CommandGroup
                key={group.id}
                heading={group.name}
                className="p-0 pb-2 last:pb-0 **:[[cmdk-group-heading]]:px-3 **:[[cmdk-group-heading]]:py-2"
              >
                {group.items.map((liveCard) => {
                  const title = feedText(liveCard.metadata.title) || liveCard.source.title

                  return (
                    <CommandItem
                      key={liveCard.id}
                      className="gap-3 rounded-xl px-3 py-2.5 hover:bg-muted"
                      value={`${group.id}:${liveCard.id}`}
                      keywords={[
                        liveCard.id,
                        liveCard.source.title,
                        feedText(liveCard.metadata.title),
                        group.name,
                      ]}
                      // Hover must not select: keyboard owns the preview; pointer commits only on click.
                      onPointerMove={event => event.preventDefault()}
                    >
                      <SearchLiveCardIcon liveCard={liveCard} />
                      <span className="min-w-0 flex-1 truncate font-medium">
                        {title}
                      </span>
                      {title !== liveCard.source.title && (
                        <span className="shrink-0 text-xs text-muted-foreground group-data-[selected=true]/command-item:text-foreground/55">
                          {liveCard.source.title}
                        </span>
                      )}
                    </CommandItem>
                  )
                })}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
        <aside
          aria-label={t("liveCard")}
          className="relative h-129 w-104 p-2 before:absolute before:inset-y-0 before:left-0 before:w-px before:bg-foreground/5"
        >
          {activeLiveCard && (
            <DndContext
              onDragStart={() => setIsDragging(true)}
              onDrop={() => setIsDragging(false)}
            >
              <SortableLiveCard
                key={activeLiveCard.id}
                eager
                feed={activeLiveCard}
                className="overflow-hidden rounded-3xl"
              />
            </DndContext>
          )}
        </aside>
      </SquircleBox>
    </ContentDialogContent>
  )
}
