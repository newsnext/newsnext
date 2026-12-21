import type { FeedDescriptor, LiveCardPatch } from "@newsnext/sdk/models"
import type { BoardPlacement } from "./board-placement"
import type { Board } from "@/lib/board"
import { feedText } from "@newsnext/sdk/models"
import { Button } from "@newsnext/ui/components/button"
import { Dialog } from "@newsnext/ui/components/dialog"
import { pickBy } from "es-toolkit"
import { createMemo, createSignal, For } from "solid-js"
import { LiveCard } from "@/components/live-card"
import { CardSearchContent, CardSearchItem, CardSearchPanel, createSearchSelection } from "@/components/search/card-search"
import { useAsyncAction } from "@/hooks/use-async-action"
import { useI18n } from "@/hooks/use-i18n"
import { daemonCall } from "@/lib/daemon"
import { displayQuery } from "@/lib/display-query"
import { applyLiveCardPatch } from "@/lib/feed/live-cards"
import { createLiveCard } from "@/store/board"
import { PhCircleDashed, PhPlus } from "../icons/ph"

function feedKeywords(feed: FeedDescriptor) {
  const source = feed.source.title
  const title = feed.name ?? feedText(feed.metadata.title)
  return [feed.id, feed.metadata.description ?? "", `${source} ${title}`, `${title} ${source}`]
}

export function AddCardDialog(props: {
  board: Pick<Board, "id" | "name">
  onClose: () => void
  onCreated: (placement: BoardPlacement) => Promise<void>
}) {
  const i18n = useI18n()
  const catalog = displayQuery(() => ({
    queryKey: ["feed-catalog"],
    queryFn: ({ signal }) => daemonCall<FeedDescriptor[]>("app.feedCatalog", {}, { signal }),
  }))
  const selection = createSearchSelection()
  const selected = createMemo(() => catalog.data?.find(feed => feed.id === selection.value()))
  const [drafts, setDrafts] = createSignal(new Map<string, LiveCardPatch>())
  const create = useAsyncAction(() => i18n.t("createLiveCardFailed"))
  let previewNode: HTMLElement | null = null
  const label = () => i18n.t("addCardToBoard", { board: props.board.name })

  function updateDraft(id: string, patch: LiveCardPatch) {
    create.resetError()
    setDrafts((prev) => {
      const current = prev.get(id)
      // Parameter saves replace the full form (including reset). Metadata saves contain only edited fields.
      const next = { ...current, ...patch }
      if (patch.metadata) next.metadata = { ...current?.metadata, ...pickBy(patch.metadata, value => value !== undefined) }
      return new Map(prev).set(id, next)
    })
  }

  async function add() {
    const feedId = selected()?.id
    if (!feedId) return
    const boardId = props.board.id
    const preview = previewNode
    const patch = drafts().get(feedId) ?? {}
    await create.run(async () => {
      const { cardId } = await createLiveCard({ boardId, feedId, patch })
      await props.onCreated({ boardId, layer: "now", id: cardId, preview })
    })
  }
  return (
    <Dialog open onOpenChange={open => !open && !create.isPending && props.onClose()}>
      <CardSearchContent label={label()} description={i18n.t("searchFeeds")}>
        <CardSearchPanel
          label={i18n.t("searchFeeds")}
          placeholder={i18n.t("searchFeeds")}
          empty={catalog.isSuccess ? i18n.t("noFeedsFound") : undefined}
          selected={selected()}
          preview={(feed) => {
            const draft = createMemo(() => {
              const descriptor = feed()
              const feedId = descriptor.id
              return applyLiveCardPatch({ ...descriptor, feedId, id: `tmp:catalog:${feedId}`, boardId: null }, drafts().get(feedId) ?? {})
            })
            return (
              <LiveCard
                eager
                nodeRef={(node) => {
                  previewNode = node
                }}
                feed={draft()}
                target={{ kind: "draft", onPatchChange: patch => updateDraft(feed().id, patch) }}
                class="size-full"
              />
            )
          }}
          footer={(
            <div class="shrink-0 p-3">
              {create.error && <p role="alert" class="mb-2 text-sm text-destructive">{create.error}</p>}
              <Button class="w-full" disabled={!selected() || create.isPending} onClick={() => void add()}>
                {create.isPending ? <PhCircleDashed class="animate-spin" /> : <PhPlus />}
                <span class="truncate">{label()}</span>
              </Button>
            </div>
          )}
        >
          {catalog.isPending && <PhCircleDashed class="mx-auto my-8 size-5 animate-spin" />}
          {catalog.isError && (
            <div role="alert" class="p-3 text-sm">
              {i18n.t("loadFeedFailed")}
              {" "}
              <Button size="sm" onClick={() => void catalog.refetch()}>{i18n.t("retry")}</Button>
            </div>
          )}
          <For each={catalog.data ?? []} keyed={feed => feed.id}>
            {feed => (
              <CardSearchItem
                value={feed().id}
                item={feed()}
                keywords={feedKeywords(feed())}
                tooltip={[feed().metadata.description, feed().id].filter(Boolean).join("\n")}
                onHighlightChange={selection.track}
              />
            )}
          </For>
        </CardSearchPanel>
      </CardSearchContent>
    </Dialog>
  )
}
