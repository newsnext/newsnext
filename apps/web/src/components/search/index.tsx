import type { JSX } from "@solidjs/web"
import type { Board } from "@/lib/board"
import type { LiveCardViewModel } from "@/types/feed"
import { SHORTCUT_DEFINITIONS } from "@newsnext/application/settings/shortcuts"
import { buttonClassName } from "@newsnext/ui/components/button"
import { CommandGroup } from "@newsnext/ui/components/command"
import { Dialog, DialogTrigger } from "@newsnext/ui/components/dialog"
import { formatForDisplay } from "@tanstack/hotkeys"
import { createMemo, createSignal, For } from "solid-js"
import { DndContext } from "@/hooks/use-dnd-context"
import { useHotkey } from "@/hooks/use-hotkeys"
import { useI18n } from "@/hooks/use-i18n"
import { useLiveCardSummaries } from "@/hooks/use-live-card-summaries"
import { buildLiveCards } from "@/lib/feed"
import { boards as storeBoards, liveCards as storeLiveCards } from "@/store/board"
import { shortcutSettings as storeShortcutSettings } from "@/store/settings"
import { PhMagnifyingGlass } from "../icons/ph"
import { SortableLiveCard } from "../live-card/draggable-live-card"
import { CardSearchContent, CardSearchItem, CardSearchPanel, createSearchSelection } from "./card-search"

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
  return (
    <CardSearchContent label={i18n.t("searchLiveCards")} description={i18n.t("searchDescription")} dragging={isDragging()}>
      <SearchDialogPanel onDraggingChange={setIsDragging} />
    </CardSearchContent>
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
  const selection = createSearchSelection()
  const itemsByValue = createMemo(() => new Map<string, LiveCardViewModel>(groups().flatMap(group => group.items.map(card => [searchItemValue(group.id, card.id), card] as const))))
  const activeLiveCard = createMemo(() => itemsByValue().get(selection.value() ?? ""))
  return (
    <CardSearchPanel
      label={i18n.t("searchLiveCards")}
      placeholder={i18n.t("searchPlaceholder")}
      empty={resultsReady() ? i18n.t("noLiveCardsFound") : undefined}
      selected={activeLiveCard()}
      preview={card => (
        <DndContext onDragStart={() => props.onDraggingChange(true)} onDrop={() => props.onDraggingChange(false)}>
          <SortableLiveCard eager feed={card()} class="size-full overflow-hidden rounded-3xl" />
        </DndContext>
      )}
    >
      <For each={groups()} keyed={value => value.id}>
        {group => (
          <CommandGroup heading={group().name} class="p-0 pb-2 last:pb-0">
            <For each={group().items} keyed={value => value.id}>
              {card => (
                <CardSearchItem
                  value={searchItemValue(group().id, card().id)}
                  item={card()}
                  onHighlightChange={selection.track}
                  keywords={[card().id, group().name]}
                />
              )}
            </For>
          </CommandGroup>
        )}
      </For>
    </CardSearchPanel>
  )
}
