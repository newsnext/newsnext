import type { FeedDescriptor } from "@newsnext/sdk/models"
import type { Accessor } from "solid-js"
import type { LiveCardViewModel } from "@/types/feed"
import type { JSX } from "@solidjs/web"
import { RSS_FEED_ID } from "@newsnext/application/feed/builtin-rss"
import { feedText } from "@newsnext/sdk/models"
import { Button } from "@newsnext/ui/components/button"
import { CommandGroup, CommandItem, CommandPanel, CommandPreview, createCommandSelection, isMobileSearch } from "@newsnext/ui/components/command"
import { PhArrowCircleLeft, PhCheck, PhEye, PhX } from "@newsnext/ui/components/icons"
import { overlayScrollbarsRef } from "@newsnext/ui/hooks/use-overlay-scrollbars"
import { createEffect, createMemo, createSignal, For, onSettled, Show } from "solid-js"
import { FeedIcon } from "@/components/card-shell/feed-icon"
import { FeedImageProvider } from "@/components/feed-image-provider"
import { useFeedIcon } from "@/hooks/use-feed-icon"
import { useI18n } from "@/hooks/use-i18n"
import { getCardHeader } from "@/lib/feed/card-presentation"

type SearchItem = FeedDescriptor | LiveCardViewModel

export interface CardSearchSelection {
  label?: string
  ids: ReadonlySet<string>
  disabled: boolean
  onToggle: (id: string) => void
}

export function CardSearch<T extends SearchItem>(props: {
  label: string
  placeholder?: string
  empty?: JSX.Element
  groups: { id: string, name: string, items: T[] }[]
  selection?: CardSearchSelection
  children?: JSX.Element
  preview: (item: Accessor<T>) => JSX.Element
  footer?: (selected: Accessor<T | undefined>) => JSX.Element
}) {
  const i18n = useI18n()
  // Keep the keyed row accessor so a refreshed result updates its preview in place.
  const { selected: activeRow, track } = createCommandSelection<Accessor<T>>()
  const selected = () => activeRow()?.()
  const media = window.matchMedia("(width < 40rem)")
  const [narrow, setNarrow] = createSignal(media.matches)
  // Defer loading on narrow screens, then retain the editor until the highlighted row changes.
  const [preview, setPreview] = createSignal<"idle" | "open" | "hidden">(() => {
    activeRow()
    return "idle" as const
  })
  const expanded = () => narrow() && preview() === "open"
  const previewRow = () => narrow() && preview() === "idle" ? undefined : activeRow()
  onSettled(() => {
    const sync = () => {
      if (media.matches) setPreview("hidden")
      setNarrow(media.matches)
    }
    media.addEventListener("change", sync)
    return () => media.removeEventListener("change", sync)
  })
  return (
    <>
      <CommandPanel
        label={props.label}
        placeholder={narrow() ? i18n.t("search") : props.placeholder}
        highlightOnHover={false}
        multiselectable={!!props.selection}
        empty={props.empty}
        previewOpen={expanded()}
        onInputFocus={() => expanded() && setPreview("hidden")}
        inputAction={narrow() && activeRow() && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            class="mr-(--inset-panel) gap-1.5"
            aria-expanded={expanded() ? "true" : "false"}
            onClick={() => setPreview(expanded() ? "hidden" : "open")}
          >
            {expanded() ? <PhArrowCircleLeft /> : <PhEye />}
            {i18n.t(expanded() ? "backToResults" : "previewCard")}
          </Button>
        )}
        footer={(
          <>
            {props.selection && <SelectedCards groups={props.groups} selection={props.selection} />}
            {props.footer?.(selected)}
          </>
        )}
      >
        {props.children}
        <For each={props.groups} keyed={group => group.id}>
          {group => (
            <CommandGroup heading={group().name}>
              <For each={group().items} keyed={item => item.id}>
                {item => <CardSearchItem item={item()} group={group().name} selection={props.selection} onHighlightChange={track(item)} />}
              </For>
            </CommandGroup>
          )}
        </For>
      </CommandPanel>
      <CommandPreview label={i18n.t("liveCard")} hidden={!activeRow() || (narrow() && !expanded())}>
        <Show when={previewRow()} keyed>{props.preview}</Show>
      </CommandPreview>
    </>
  )
}

function rssHostname(item: SearchItem) {
  if (!("feedId" in item) || item.feedId !== RSS_FEED_ID) return
  const url = item.paramsValue?.url
  return typeof url === "string" ? URL.parse(url)?.hostname : undefined
}

function SelectedCards(props: {
  groups: { name: string, items: SearchItem[] }[]
  selection: CardSearchSelection
}) {
  const i18n = useI18n()
  let list: HTMLUListElement | undefined
  // Keep checked cards accessible even when the query hides their rows.
  const cards = createMemo(() => {
    const ids = props.selection.ids
    if (!ids.size) return []
    const selected = props.groups.flatMap(group => group.items.filter(item => ids.has(item.id)).map((item) => {
      const site = rssHostname(item)
      const name = feedText(item.metadata.title) || item.source.title
      const label = site && name === item.source.title ? site : name
      return { id: item.id, label, board: group.name, site, title: [group.name, name, site].filter(Boolean).join(" · ") }
    }))
    const byLabel = Map.groupBy(selected, item => item.label)
    return selected.map((item) => {
      const matches = byLabel.get(item.label)!
      if (matches.length === 1) return { ...item, context: undefined }
      const showSite = item.site && item.site !== item.label && matches.some(other => other.site !== item.site)
      return { ...item, context: showSite ? item.site : item.board }
    })
  })
  createEffect(() => ({ ids: props.selection.ids, items: cards() }), ({ ids, items }, previous) => {
    if (!previous?.ids.size || ids.size <= previous.ids.size || !list) return
    if (list.scrollHeight <= list.clientHeight && list.scrollWidth <= list.clientWidth) return
    const added = items.findIndex(item => !previous.ids.has(item.id))
    list.children[added]?.scrollIntoView({ block: "nearest", inline: "nearest" })
  })
  function remove(id: string) {
    const focused = list?.ownerDocument.activeElement
    if (focused && list?.contains(focused)) {
      const tag = focused.closest("li")
      const next = (tag?.nextElementSibling ?? tag?.previousElementSibling)?.querySelector("button")
      const dialog = list.closest<HTMLElement>("[role=dialog]")
      const target = next ?? (isMobileSearch() ? dialog : dialog?.querySelector<HTMLInputElement>("input[role=combobox]"))
      target?.focus()
    }
    props.selection.onToggle(id)
  }
  return (
    <>
      <output class="sr-only">{props.selection.label}</output>
      <Show when={cards().length > 0}>
        <ul
          ref={[overlayScrollbarsRef(), (node) => {
            list = node
          }]}
          aria-label={props.selection.label}
          class="mx-(--inset-panel) mt-1 flex max-h-14 min-w-0 shrink-0 flex-wrap gap-1 overflow-y-auto overscroll-contain max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:overflow-y-hidden"
        >
          <For each={cards()} keyed={item => item.id}>
            {item => (
              <li class="flex min-w-0 max-w-full max-sm:shrink-0">
                <Button
                  size="xs"
                  variant="secondary"
                  class="max-w-full focus-visible:ring-inset max-sm:h-(--control-compact)"
                  title={item().title}
                  aria-label={i18n.t("deselectLiveCard", { card: item().title })}
                  disabled={props.selection.disabled}
                  onMouseDown={event => event.preventDefault()}
                  onClick={() => remove(item().id)}
                >
                  <span class="truncate">{item().label}</span>
                  {item().context && <span class="max-w-[45%] truncate text-muted-foreground">{`· ${item().context}`}</span>}
                  <PhX class="size-3 text-muted-foreground" />
                </Button>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </>
  )
}

function CardSearchItem(props: {
  item: SearchItem
  group: string
  selection?: CardSearchSelection
  onHighlightChange: (highlighted: boolean) => void
}) {
  const icon = useFeedIcon(() => props.item)
  const source = () => props.item.source
  const card = () => "feedId" in props.item ? props.item : undefined
  const checked = createMemo(() => props.selection?.ids.has(props.item.id))
  const site = createMemo(() => props.selection ? rssHostname(props.item) : undefined)
  const header = createMemo(() => {
    const title = !card() && props.item.name ? [props.item.name] : props.item.metadata.title
    return getCardHeader({
      title: title?.length ? title : source().title,
      icon: icon(),
      badge: card()?.metadata.badge,
      appOwnedIcon: !source().icon,
    })
  })
  const detail = () => site() ?? (card() && header().name !== source().title ? source().title : undefined)
  const command = createMemo(() => {
    const item = props.item
    const sourceTitle = item.source.title
    if ("feedId" in item) return {
      value: `${item.boardId}:${item.id}`,
      keywords: [sourceTitle, item.id, props.group, site() ?? ""],
    }
    const title = header().name
    return {
      value: item.id,
      tooltip: [item.metadata.description, item.id].filter(Boolean).join("\n"),
      keywords: [sourceTitle, item.id, item.metadata.description ?? "", `${sourceTitle} ${title}`, `${title} ${sourceTitle}`],
    }
  })
  return (
    <CommandItem
      class="hover:bg-muted data-disabled:opacity-100"
      value={command().value}
      title={command().tooltip}
      label={header().name}
      aria-label={props.selection ? [header().name, detail()].filter(Boolean).join(" · ") : undefined}
      aria-checked={checked() === undefined ? undefined : checked() ? "true" : "false"}
      disabled={props.selection?.disabled}
      onSelect={() => props.selection?.onToggle(props.item.id)}
      onHighlightChange={props.onHighlightChange}
      keywords={command().keywords}
    >
      <FeedImageProvider feedId={card()?.feedId ?? props.item.id} browserConnectionId={card()?.browserConnectionId}>
        <FeedIcon
          class="shrink-0"
          size="sm"
          color={source().color}
          title={card() ? header().name : source().title}
          icon={header().icon}
          appOwnedIcon={header().appOwnedIcon}
          badge={header().badge}
          loading={card() ? undefined : "lazy"}
        />
      </FeedImageProvider>
      <span class="min-w-0 flex-1 truncate font-medium">{header().name}</span>
      {detail() && <span class="max-w-[45%] shrink-0 truncate text-xs text-muted-foreground group-data-highlighted/command-item:text-foreground/55">{detail()}</span>}
      {props.selection && (
        <span
          aria-hidden="true"
          class="pointer-events-none flex size-4 shrink-0 items-center justify-center rounded-full border border-foreground/20 text-primary-foreground group-hover/command-item:border-foreground/40 group-data-highlighted/command-item:border-foreground/40 group-aria-checked/command-item:border-primary group-aria-checked/command-item:bg-primary"
        >
          {checked() && <PhCheck class="size-3" />}
        </span>
      )}
    </CommandItem>
  )
}
