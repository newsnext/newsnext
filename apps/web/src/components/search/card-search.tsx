import type { FeedDescriptor } from "@newsnext/sdk/models"
import type { Accessor } from "solid-js"
import type { LiveCardViewModel } from "@/types/feed"
import type { JSX } from "@solidjs/web"
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@newsnext/ui/components/command"
import { ContentDialogContent, DialogDescription, DialogTitle } from "@newsnext/ui/components/dialog"
import { SquircleBox } from "@newsnext/ui/components/squircle"
import { cn } from "@newsnext/ui/lib/utils"
import { createMemo, createSignal, For } from "solid-js"
import { FeedIcon } from "@/components/card-shell/feed-icon"
import { FeedImageProvider } from "@/components/feed-image-provider"
import { useFeedIcon } from "@/hooks/use-feed-icon"
import { useI18n } from "@/hooks/use-i18n"
import { createCardPresentation } from "@/lib/feed/card-presentation"

export function isMobileSearch() {
  return window.matchMedia("(width < 40rem), (pointer: coarse)").matches
}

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
      initialFocus={isMobileSearch() ? "content" : "auto"}
      radius={0}
      class={cn("h-[min(31.75rem,calc(100dvh-2rem))] sm:max-w-[50.5rem] max-sm:h-[calc(100dvh-2rem)]", hidden())}
      overlayClassName={hidden()}
      variant="bare"
      surfaceClassName="isolate p-1"
    >
      {/* Round only the background so the preview can flip without a nested clip. */}
      <SquircleBox aria-hidden="true" radius={28} class="pointer-events-none absolute inset-0 -z-10 bg-background dialog-surface zenith-theme-400/30" />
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
    <div class="grid min-h-0 min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,25rem)] grid-rows-1 max-sm:grid-cols-1 max-sm:grid-rows-[minmax(0,1fr)_minmax(0,60%)]">
      <div class="flex min-h-0 min-w-0 flex-col">
        <Command class="relative min-h-0 min-w-0 flex-1 rounded-none bg-transparent p-0" highlightOnHover={false}>
          <CommandInput autofocus={!isMobileSearch()} aria-label={props.label} placeholder={props.placeholder} wrapperClassName="p-0" inputGroupClassName="h-12 gap-2 rounded-none border-0 bg-transparent pr-5 pl-2.5 transition-none has-[>:is(input,textarea):focus-visible]:ring-0" class="placeholder:text-foreground/50" />
          <CommandList class="min-h-0 max-h-none flex-1 p-2">
            {props.children}
            {props.empty && <CommandEmpty class="flex h-full min-h-32 flex-col items-center justify-center gap-1 px-6 text-center font-medium text-foreground">{props.empty}</CommandEmpty>}
          </CommandList>
          {/* Paint the edge fade over the results without masking the whole scrolling layer. */}
          <div aria-hidden="true" class="pointer-events-none absolute inset-x-0 top-12 bottom-0 bg-[linear-gradient(color-mix(in_srgb,var(--color-theme-400)_3.5%,var(--background)),transparent_0.5rem,transparent_calc(100%_-_0.5rem),var(--background))]" />
        </Command>
        {props.footer}
      </div>
      <aside aria-label={i18n.t("liveCard")} class="min-h-0 min-w-0 overflow-hidden">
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
  return (
    <CommandItem
      class="gap-3 rounded-xl px-3 py-2.5 hover:bg-muted"
      value={props.value}
      title={props.tooltip}
      label={header().name}
      onSelect={(event) => {
        if (event.type !== "click" || !isMobileSearch() || !(event.target instanceof Element)) return
        event.target.closest<HTMLElement>("[role=dialog]")?.focus({ preventScroll: true })
      }}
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
