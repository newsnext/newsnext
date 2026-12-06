import type { JSX } from "@solidjs/web"
import type { Board } from "@/lib/board"
import type { LiveCardViewModel } from "@/types/feed"
import { SHORTCUT_DEFINITIONS } from "@newsnext/application/settings/shortcuts"
import { feedText } from "@newsnext/sdk/models"
import { buttonClassName } from "@newsnext/ui/components/button"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@newsnext/ui/components/command"
import { ContentDialogContent, Dialog, DialogDescription, DialogTitle, DialogTrigger } from "@newsnext/ui/components/dialog"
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
import { buildLiveCards } from "@/lib/feed"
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
  return boards.flatMap((board) => {
    const cardIds = new Set(board.nowLayer.liveCards.map(card => card.cardId))
    const items = liveCards
      .filter(card => cardIds.has(card.id))
      .map(card => ({ ...card, boardId: board.id }))
    return items.length ? [{ id: board.id, name: board.name, items }] : []
  })
}
function searchItemValue(boardId: string, cardId: string) {
  return `${boardId}:${cardId}`
}
function SearchLiveCardIcon(props: {
  liveCard: LiveCardViewModel
}): JSX.Element {
  const icon = useFeedIcon(() => props.liveCard)
  const presentation = createMemo(() => createCardPresentation({ card: { title: props.liveCard.metadata.title?.length ? props.liveCard.metadata.title : [props.liveCard.source.title], collection: props.liveCard.feedMetadata, icon: icon(), badge: props.liveCard.metadata.badge } }))
  return (<FeedImageProvider feedId={props.liveCard.feedId}><FeedIcon badge={presentation().header.badge} class="shrink-0" color={props.liveCard.source.color} icon={presentation().header.icon} appOwnedIcon={!props.liveCard.source.icon} size="sm" title={presentation().header.name} /></FeedImageProvider>)
}
export function SearchDialog(): JSX.Element {
  const i18n = useI18n()
  const [open, setOpen] = createSignal(false)
  const shortcuts = storeShortcutSettings
  useHotkey(() => shortcuts().search, () => setOpen(prev => !prev), {
    meta: {
      name: SHORTCUT_DEFINITIONS.search.label,
      description: SHORTCUT_DEFINITIONS.search.description,
    },
    requireReset: true,
  })
  return (
    <Dialog open={open()} onOpenChange={setOpen}>
      <DialogTrigger class={buttonClassName({ variant: "ghost", size: "icon", class: "island-pill size-10" })} aria-label={i18n.t("search")} title={shortcuts().search ? `${i18n.t("search")} (${formatForDisplay(shortcuts().search!)})` : i18n.t("search")}>
        <PhMagnifyingGlass class="size-5" />
      </DialogTrigger>
      <SearchDialogContent />
    </Dialog>
  )
}
function SearchDialogContent(): JSX.Element {
  const i18n = useI18n()
  const [isDragging, setIsDragging] = createSignal(false)
  const dragHiddenClass = () => isDragging() ? "pointer-events-none opacity-0 transition-none" : undefined
  return (
    <ContentDialogContent
      // Native corner clipping can drop descendant paint while the preview mounts.
      nativeCorners={false}
      class={cn("h-129 sm:max-w-[51rem]", dragHiddenClass())}
      overlayClassName={dragHiddenClass()}
      surfaceClassName="p-0"
    >
      <DialogTitle class="sr-only">{i18n.t("searchLiveCards")}</DialogTitle>
      <DialogDescription class="sr-only">
        {i18n.t("searchDescription")}
      </DialogDescription>

      <SearchDialogPanel onDraggingChange={setIsDragging} />
    </ContentDialogContent>
  )
}

function SearchDialogPanel(props: { onDraggingChange: (dragging: boolean) => void }): JSX.Element {
  const i18n = useI18n()
  const summaries = useLiveCardSummaries()
  const resultsReady = () => !summaries.isPending
  const groups = createMemo(() => resultsReady()
    ? groupSearchItems(buildLiveCards({
        summaries: summaries.data,
        liveCards: storeLiveCards(),
        boardId: null,
      }), storeBoards())
    : [])
  const [activeValue, setActiveValue] = createSignal<string>()
  const trackHighlight = (value: string, highlighted: boolean) => setActiveValue(previous => highlighted ? value : previous === value ? undefined : previous)
  const itemsByValue = createMemo(() => new Map<string, LiveCardViewModel>(groups().flatMap(group => group.items.map(card => [searchItemValue(group.id, card.id), card] as const))))
  const activeLiveCard = createMemo(() => itemsByValue().get(activeValue() ?? ""))
  return (
    <SquircleBox radius="2xl" class="grid min-h-0 grid-cols-[25rem_26rem]">
      <Command
        class="min-w-0 rounded-none bg-transparent p-0"
        highlightOnHover={false}
      >
        <CommandInput autofocus aria-label={i18n.t("searchLiveCards")} placeholder={i18n.t("searchPlaceholder")} wrapperClassName="p-0" inputGroupClassName="h-12 rounded-none border-0 border-b border-foreground/5 bg-transparent px-1 shadow-none transition-none has-[>:is(input,textarea):focus-visible]:border-foreground/15 has-[>:is(input,textarea):focus-visible]:ring-0" class="text-sm placeholder:text-foreground/40" />
        <CommandList class="min-h-0 max-h-none flex-1 p-2">
          <CommandEmpty class="flex h-full min-h-32 flex-col items-center justify-center gap-1 px-6 text-center">
            <span class="font-medium text-foreground">{resultsReady() && i18n.t("noLiveCardsFound")}</span>
          </CommandEmpty>
          <For each={groups()} keyed={value => value.id}>
            {group => (
              <CommandGroup heading={group().name} class="p-0 pb-2 last:pb-0">
                <For each={group().items} keyed={value => value.id}>
                  {(liveCard) => {
                    const title = createMemo(() => feedText(liveCard().metadata.title) || liveCard().source.title)
                    return (
                      <CommandItem
                        class="gap-3 rounded-xl px-3 py-2.5 hover:bg-muted"
                        value={searchItemValue(group().id, liveCard().id)}
                        label={title()}
                        onHighlightChange={trackHighlight}
                        keywords={[
                          liveCard().id,
                          liveCard().source.title,
                          group().name,
                        ]}
                      >
                        <SearchLiveCardIcon liveCard={liveCard()} />
                        <span class="min-w-0 flex-1 truncate font-medium">
                          {title()}
                        </span>
                        {title() !== liveCard().source.title && (
                          <span class="shrink-0 text-xs text-muted-foreground group-data-highlighted/command-item:text-foreground/55">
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
            <DndContext onDragStart={() => props.onDraggingChange(true)} onDrop={() => props.onDraggingChange(false)}>
              <SortableLiveCard eager feed={card()} class="overflow-hidden rounded-3xl" />
            </DndContext>
          )}
        </For>
      </aside>
    </SquircleBox>
  )
}
