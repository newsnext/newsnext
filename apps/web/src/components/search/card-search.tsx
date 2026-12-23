import type { FeedDescriptor } from "@newsnext/sdk/models"
import type { Accessor } from "solid-js"
import type { LiveCardViewModel } from "@/types/feed"
import type { JSX } from "@solidjs/web"
import { CommandGroup, CommandItem, CommandPanel, CommandPreview, createCommandSelection } from "@newsnext/ui/components/command"
import { createMemo, For, Show } from "solid-js"
import { FeedIcon } from "@/components/card-shell/feed-icon"
import { FeedImageProvider } from "@/components/feed-image-provider"
import { useFeedIcon } from "@/hooks/use-feed-icon"
import { useI18n } from "@/hooks/use-i18n"
import { createCardPresentation } from "@/lib/feed/card-presentation"

type SearchItem = FeedDescriptor | LiveCardViewModel

export function CardSearch<T extends SearchItem>(props: {
  label: string
  placeholder?: string
  empty?: JSX.Element
  groups: { id: string, name: string, items: T[] }[]
  children?: JSX.Element
  preview: (item: Accessor<T>) => JSX.Element
  footer?: (selected: Accessor<T | undefined>) => JSX.Element
}) {
  const i18n = useI18n()
  // Keep the keyed row accessor so a refreshed result updates its preview in place.
  const { selected: activeRow, track } = createCommandSelection<Accessor<T>>()
  const selected = () => activeRow()?.()
  return (
    <>
      <CommandPanel label={props.label} placeholder={props.placeholder} highlightOnHover={false} empty={props.empty} footer={props.footer?.(selected)}>
        {props.children}
        <For each={props.groups} keyed={group => group.id}>
          {group => (
            <CommandGroup heading={group().name} class="p-0 pb-2 last:pb-0">
              <For each={group().items} keyed={item => item.id}>
                {item => <CardSearchItem item={item()} group={group().name} onHighlightChange={track(item)} />}
              </For>
            </CommandGroup>
          )}
        </For>
      </CommandPanel>
      <CommandPreview label={i18n.t("liveCard")}>
        <Show when={activeRow()} keyed>{props.preview}</Show>
      </CommandPreview>
    </>
  )
}

function CardSearchItem(props: {
  item: SearchItem
  group: string
  onHighlightChange: (highlighted: boolean) => void
}) {
  const icon = useFeedIcon(() => props.item)
  const source = () => props.item.source
  const card = () => "feedId" in props.item ? props.item : undefined
  const header = createMemo(() => {
    const title = !card() && props.item.name ? [props.item.name] : props.item.metadata.title
    return createCardPresentation({
      card: {
        title: title?.length ? title : [source().title],
        collection: card()?.feedMetadata,
        icon: icon(),
        badge: card()?.metadata.badge,
      },
    }).header
  })
  const command = createMemo(() => {
    const item = props.item
    const sourceTitle = item.source.title
    if ("feedId" in item) return {
      value: `${item.boardId}:${item.id}`,
      keywords: [sourceTitle, item.id, props.group],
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
      class="gap-3 rounded-xl px-3 py-2.5 hover:bg-muted"
      value={command().value}
      title={command().tooltip}
      label={header().name}
      onHighlightChange={props.onHighlightChange}
      keywords={command().keywords}
    >
      <FeedImageProvider feedId={card()?.feedId ?? props.item.id}>
        <FeedIcon
          class="shrink-0"
          size="sm"
          color={source().color}
          title={card() ? header().name : source().title}
          icon={header().icon}
          appOwnedIcon={!source().icon}
          badge={header().badge}
          loading={card() ? undefined : "lazy"}
        />
      </FeedImageProvider>
      <span class="min-w-0 flex-1 truncate font-medium">{header().name}</span>
      {card() && header().name !== source().title && <span class="max-w-[45%] shrink-0 truncate text-xs text-muted-foreground group-data-highlighted/command-item:text-foreground/55">{source().title}</span>}
    </CommandItem>
  )
}
