import type { JSX } from "@solidjs/web"
import type { Board } from "@/lib/board"
import type { LiveCardViewModel } from "@/types/feed"
import { DEFAULT_SHORTCUT_SETTINGS, SHORTCUT_DEFINITIONS } from "@newsnext/application/settings/shortcuts"
import { feedText } from "@newsnext/sdk/models"
import { Button } from "@newsnext/ui/components/button"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@newsnext/ui/components/command"
import { ContentDialogContent, Dialog, DialogDescription, DialogTitle } from "@newsnext/ui/components/dialog"
import { SquircleBox } from "@newsnext/ui/components/squircle"
import { cn } from "@newsnext/ui/lib/utils"
import { formatForDisplay } from "@tanstack/hotkeys"
import { createMemo, createSignal, For } from "solid-js"
import { FeedIcon } from "@/components/card-shell/feed-icon"
import { FeedImageProvider } from "@/components/feed-image-provider"
import { DndContext } from "@/hooks/use-dnd-context"
import { useFeedIcon } from "@/hooks/use-feed-icon"
import { useHotkey } from "@/hooks/use-hotkeys"
import { useI18n } from "@/hooks/use-i18n"
import { useLiveCardSummaries } from "@/hooks/use-live-card-summaries"
import { applyFeedMetadata, buildLiveCards } from "@/lib/feed"
import { createCardPresentation } from "@/lib/feed/card-presentation"
import { boards as storeBoards, liveCards as storeLiveCards } from "@/store/board"
import { shortcutSettings as storeShortcutSettings } from "@/store/settings"
import { PhMagnifyingGlass } from "../icons/ph"
import { SortableLiveCard } from "../live-card/draggable-live-card"

interface SearchGroup {
  id: string
  name: string
  items: LiveCardViewModel[]
}
function groupSearchItems(liveCards: LiveCardViewModel[], boards: Board[]): SearchGroup[] {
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
function SearchLiveCardIcon(props: {
  liveCard: LiveCardViewModel
}): JSX.Element {
  const icon = useFeedIcon(() => props.liveCard)
  const presentation = createMemo(() => createCardPresentation({ card: { title: props.liveCard.metadata.title?.length ? props.liveCard.metadata.title : [props.liveCard.source.title], collection: props.liveCard.feedMetadata, icon: icon(), badge: props.liveCard.metadata.badge } }))
  return (<FeedImageProvider feedId={props.liveCard.feedId}><FeedIcon badge={presentation().header.badge} class="shrink-0" color={props.liveCard.source.color} icon={presentation().header.icon} size="sm" title={presentation().header.name} /></FeedImageProvider>)
}
export function SearchDialog(): JSX.Element {
  const i18n = useI18n()
  const [open, setOpen] = createSignal(false)
  const shortcuts = storeShortcutSettings
  useHotkey(() => shortcuts().search ?? DEFAULT_SHORTCUT_SETTINGS.search, () => setOpen(prev => !prev), {
    get enabled() {
      return shortcuts().search !== null
    },
    meta: {
      name: SHORTCUT_DEFINITIONS.search.label,
      description: SHORTCUT_DEFINITIONS.search.description,
    },
    requireReset: true,
  })
  return (
    <>
      <Button type="button" variant="ghost" size="icon" class="island-pill size-10" title={shortcuts().search ? `${i18n.t("search")} (${formatForDisplay(shortcuts().search!)})` : i18n.t("search")} onClick={() => setOpen(true)}>
        <PhMagnifyingGlass class="size-5" />
      </Button>

      <Dialog open={open()} onOpenChange={setOpen}>
        {open() && <SearchDialogContent />}
      </Dialog>
    </>
  )
}
function SearchDialogContent(): JSX.Element {
  const boards = storeBoards
  const savedCards = storeLiveCards
  const summaries = useLiveCardSummaries(() => savedCards())
  const resolvedLiveCards = createMemo<LiveCardViewModel[]>(() => {
    const byCardId = new Map(summaries.data?.map(summary => [summary.cardId, summary]))
    return buildLiveCards({
      feeds: summaries.data?.flatMap(summary => summary.feed ? [summary.feed] : []) ?? [],
      liveCards: savedCards(),
      boardId: null,
    }).map(liveCard => applyFeedMetadata(liveCard, byCardId.get(liveCard.id)?.metadata))
  })
  const searchGroups = createMemo(() => groupSearchItems(resolvedLiveCards(), boards()))
  return <>{summaries.isPending ? null : (<SearchModalContent groups={searchGroups()} />)}</>
}
export function SearchModalContent(props: {
  groups: SearchGroup[]
}): JSX.Element {
  const i18n = useI18n()
  const [activeValue, setActiveValue] = createSignal<string>()
  const [isDragging, setIsDragging] = createSignal(false)
  const itemsByValue = createMemo(() => new Map<string, LiveCardViewModel>(props.groups.flatMap(group => group.items.map(liveCard => [`${group.id}:${liveCard.id}`, liveCard] as const))))
  const activeLiveCard = createMemo(() => activeValue() ? itemsByValue().get(activeValue()!) : undefined)
  return (
    <ContentDialogContent
    // Native corner clipping can drop descendant paint while the preview mounts.
      nativeCorners={false}
      class={cn("h-129 data-expanded:animate-none data-closed:animate-none sm:max-w-[51rem]", isDragging() && "pointer-events-none opacity-0")}
      overlayClassName={cn("transition-none data-expanded:animate-none data-closed:animate-none data-starting-style:opacity-100 data-ending-style:opacity-100", isDragging() && "pointer-events-none opacity-0 data-starting-style:opacity-0 data-ending-style:opacity-0")}
      surfaceClassName="p-0"
    >
      <DialogTitle class="sr-only">{i18n.t("searchLiveCards")}</DialogTitle>
      <DialogDescription class="sr-only">
        {i18n.t("searchDescription")}
      </DialogDescription>

      <SquircleBox radius="2xl" class="grid min-h-0 grid-cols-[25rem_26rem]">
        <Command class="min-w-0 rounded-none bg-transparent p-0" onValueChange={setActiveValue}>
          <CommandInput autofocus aria-label={i18n.t("searchLiveCards")} placeholder={i18n.t("searchPlaceholder")} wrapperClassName="p-0" inputGroupClassName="h-12 rounded-none border-0 border-b border-foreground/5 bg-transparent px-1 shadow-none transition-none has-[[data-slot=input-group-control]:focus-visible]:border-foreground/15 has-[[data-slot=input-group-control]:focus-visible]:ring-0" class="text-sm placeholder:text-foreground/40" />
          <CommandList class="min-h-0 max-h-none flex-1 p-2">
            <CommandEmpty class="flex h-full min-h-32 flex-col items-center justify-center gap-1 px-6 text-center">
              <span class="font-medium text-foreground">{i18n.t("noLiveCardsFound")}</span>
            </CommandEmpty>
            <For each={props.groups} keyed={value => value.id}>
              {group => (
                <CommandGroup heading={group().name} class="p-0 pb-2 last:pb-0 **:[[cmdk-group-heading]]:px-3 **:[[cmdk-group-heading]]:py-2">
                  <For each={group().items} keyed={value => value.id}>
                    {(liveCard) => {
                      const title = createMemo(() => feedText(liveCard().metadata.title) || liveCard().source.title)
                      return (
                        <CommandItem
                          class="gap-3 rounded-xl px-3 py-2.5 hover:bg-muted"
                          value={`${group().id}:${liveCard().id}`}
                          keywords={[
                            liveCard().id,
                            liveCard().source.title,
                            feedText(liveCard().metadata.title),
                            group().name,
                          ]}
                          // Hover must not select: keyboard owns the preview; pointer commits only on click.
                          onPointerMove={event => event.preventDefault()}
                        >
                          <SearchLiveCardIcon liveCard={liveCard()} />
                          <span class="min-w-0 flex-1 truncate font-medium">
                            {title()}
                          </span>
                          {title() !== liveCard().source.title && (
                            <span class="shrink-0 text-xs text-muted-foreground group-data-[selected=true]/command-item:text-foreground/55">
                              {liveCard().source.title}
                            </span>
                          )}
                        </CommandItem>
                      )
                    }}
                  </For>
                </CommandGroup>
              )}
            </For>
          </CommandList>
        </Command>
        <aside aria-label={i18n.t("liveCard")} class="relative h-129 w-104 p-2 before:absolute before:inset-y-0 before:left-0 before:w-px before:bg-foreground/5">
          <For each={activeLiveCard() ? [activeLiveCard()!] : []} keyed={card => card.id}>
            {card => (
              <DndContext onDragStart={() => setIsDragging(true)} onDrop={() => setIsDragging(false)}>
                <SortableLiveCard eager feed={card()} class="overflow-hidden rounded-3xl" />
              </DndContext>
            )}
          </For>
        </aside>
      </SquircleBox>
    </ContentDialogContent>
  )
}
