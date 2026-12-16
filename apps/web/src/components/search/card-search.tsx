import type { FeedDescriptor } from "@newsnext/sdk/models"
import type { Accessor } from "solid-js"
import type { LiveCardViewModel } from "@/types/feed"
import type { JSX } from "@solidjs/web"
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@newsnext/ui/components/command"
import { ContentDialogContent, DialogDescription, DialogTitle } from "@newsnext/ui/components/dialog"
import { cn } from "@newsnext/ui/lib/utils"
import { createMemo, createSignal, For } from "solid-js"
import { FeedIcon } from "@/components/card-shell/feed-icon"
import { FeedImageProvider } from "@/components/feed-image-provider"
import { useFeedIcon } from "@/hooks/use-feed-icon"
import { useI18n } from "@/hooks/use-i18n"
import { createCardPresentation } from "@/lib/feed/card-presentation"

export function createSearchSelection() {
  const [value, setValue] = createSignal<string>()
  const track = (id: string, highlighted: boolean) => setValue(previous => highlighted ? id : previous === id ? undefined : previous)
  return { value, track }
}

export function CardSearchContent(props: {
  label: string
  description: string
  dragging?: boolean
  children: JSX.Element
}) {
  const hidden = () => props.dragging ? "pointer-events-none opacity-0 transition-none" : undefined
  return (
    <ContentDialogContent
      // Keep the flipping preview under one rounded clip. Nested clips can hide its composited faces.
      radius={0}
      class={cn("rounded-3xl h-[min(32.25rem,calc(100dvh-2rem))] sm:max-w-[51rem] max-sm:h-[calc(100dvh-2rem)]", hidden())}
      overlayClassName={hidden()}
      surfaceClassName="p-0"
    >
      <DialogTitle class="sr-only">{props.label}</DialogTitle>
      <DialogDescription class="sr-only">{props.description}</DialogDescription>
      {props.children}
    </ContentDialogContent>
  )
}

export function CardSearchPanel<T extends { id: string }>(props: {
  label: string
  placeholder: string
  empty?: JSX.Element
  children: JSX.Element
  selected: T | undefined
  preview: (item: Accessor<T>) => JSX.Element
  footer?: JSX.Element
}) {
  const i18n = useI18n()
  return (
    <div class="grid min-h-0 min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,26rem)] grid-rows-1 max-sm:grid-cols-1 max-sm:grid-rows-[minmax(0,1fr)_minmax(0,60%)]">
      <div class="flex min-h-0 min-w-0 flex-col">
        <Command class="min-h-0 min-w-0 flex-1 rounded-none bg-transparent p-0" highlightOnHover={false}>
          <CommandInput autofocus aria-label={props.label} placeholder={props.placeholder} wrapperClassName="p-0" inputGroupClassName="h-12 rounded-none border-0 border-b border-foreground/5 bg-transparent px-1 shadow-none transition-none has-[>:is(input,textarea):focus-visible]:border-foreground/15 has-[>:is(input,textarea):focus-visible]:ring-0" class="text-sm placeholder:text-foreground/40" />
          <CommandList class="min-h-0 max-h-none flex-1 p-2">
            {props.children}
            {props.empty && <CommandEmpty class="flex h-full min-h-32 flex-col items-center justify-center gap-1 px-6 text-center font-medium text-foreground">{props.empty}</CommandEmpty>}
          </CommandList>
        </Command>
        {props.footer}
      </div>
      <aside aria-label={i18n.t("liveCard")} class="relative min-h-0 min-w-0 p-2 before:absolute before:inset-y-0 before:left-0 before:w-px before:bg-foreground/5 max-sm:before:h-px max-sm:before:w-full">
        <For each={props.selected ? [props.selected] : []} keyed={item => item.id}>
          {props.preview}
        </For>
      </aside>
    </div>
  )
}

export function CardSearchItem(props: {
  value: string
  item: FeedDescriptor | LiveCardViewModel
  keywords: string[]
  onHighlightChange: (value: string, highlighted: boolean) => void
  tooltip?: string
}) {
  const icon = useFeedIcon(() => props.item)
  const source = () => props.item.source
  const card = () => "feedId" in props.item ? props.item : undefined
  const header = createMemo(() => {
    const title = props.item.metadata.title
    return createCardPresentation({
      card: {
        title: title?.length ? title : [source().title],
        collection: card()?.feedMetadata,
        icon: icon(),
        badge: card()?.metadata.badge,
      },
    }).header
  })
  return (
    <CommandItem
      class="gap-3 rounded-xl px-3 py-2.5 hover:bg-muted"
      value={props.value}
      title={props.tooltip}
      label={header().name}
      onHighlightChange={props.onHighlightChange}
      keywords={[source().title, ...props.keywords]}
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
      {header().name !== source().title && <span class="max-w-[45%] shrink-0 truncate text-xs text-muted-foreground group-data-highlighted/command-item:text-foreground/55">{source().title}</span>}
    </CommandItem>
  )
}
