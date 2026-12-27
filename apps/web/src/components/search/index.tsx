import type { JSX } from "@solidjs/web"
import type { CardSearchSelection } from "./card-search"
import { SHORTCUT_DEFINITIONS } from "@newsnext/application/settings/shortcuts"
import { buttonClassName } from "@newsnext/ui/components/button"
import { CommandDialogContent } from "@newsnext/ui/components/command"
import { Dialog, DialogTrigger } from "@newsnext/ui/components/dialog"
import { formatForDisplay } from "@tanstack/hotkeys"
import { createMemo, createSignal } from "solid-js"
import { DndContext } from "@/hooks/use-dnd-context"
import { useHotkey } from "@/hooks/use-hotkeys"
import { useI18n } from "@/hooks/use-i18n"
import { useLiveCardSummaries } from "@/hooks/use-live-card-summaries"
import { buildCardSearchGroups } from "@/lib/feed"
import { boards } from "@/store/board"
import { shortcutSettings } from "@/store/settings"
import { PhMagnifyingGlass } from "../icons/ph"
import { DraggableLiveCard } from "../live-card/draggable-live-card"
import { CardSearch } from "./card-search"

export function SearchDialog(): JSX.Element {
  const i18n = useI18n()
  const [open, setOpen] = createSignal(false)
  const [isDragging, setIsDragging] = createSignal(false)
  useHotkey(() => shortcutSettings().search, () => setOpen(prev => !prev), {
    meta: {
      name: SHORTCUT_DEFINITIONS.search.label,
      description: SHORTCUT_DEFINITIONS.search.description,
    },
    requireReset: true,
  })
  return (
    <Dialog open={open()} onOpenChange={setOpen}>
      <DialogTrigger class={buttonClassName({ variant: "ghost", size: "icon", class: "island-pill size-10" })} aria-label={i18n.t("search")} title={shortcutSettings().search ? `${i18n.t("search")} (${formatForDisplay(shortcutSettings().search!)})` : i18n.t("search")}>
        <PhMagnifyingGlass class="size-5" />
      </DialogTrigger>
      <CommandDialogContent title={i18n.t("searchLiveCards")} description={i18n.t("searchDescription")} hidden={isDragging()}>
        <DndContext kind="card" onDragStart={() => setIsDragging(true)} onDrop={() => setIsDragging(false)}>
          <LiveCardSearchPanel />
        </DndContext>
      </CommandDialogContent>
    </Dialog>
  )
}

export function LiveCardSearchPanel(props: {
  selection?: CardSearchSelection
  footer?: JSX.Element
}): JSX.Element {
  const i18n = useI18n()
  const summaries = useLiveCardSummaries()
  const resultsReady = () => !summaries.isPending
  const groups = createMemo(() => resultsReady() ? buildCardSearchGroups(boards(), summaries.byId()) : [])
  return (
    <CardSearch
      label={i18n.t("searchLiveCards")}
      placeholder={i18n.t("searchPlaceholder")}
      empty={resultsReady() ? i18n.t("noLiveCardsFound") : undefined}
      groups={groups()}
      selection={props.selection}
      footer={() => props.footer}
      preview={card => <DraggableLiveCard eager frontOnly={!!props.selection} sortable={!props.selection} feed={card()} class="size-full" />}
    />
  )
}
