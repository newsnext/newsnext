import type { FeedDescriptor, LiveCardPatch } from "@newsnext/sdk/models"
import type { BoardPlacement } from "./board-placement"
import type { Board } from "@/lib/board"
import { Button } from "@newsnext/ui/components/button"
import { CommandDialogContent } from "@newsnext/ui/components/command"
import { Dialog } from "@newsnext/ui/components/dialog"
import { PhCircleDashed, PhPlus } from "@newsnext/ui/components/icons"
import { pickBy } from "es-toolkit"
import { createMemo, createSignal } from "solid-js"
import { LiveCard } from "@/components/live-card"
import { CardSearch } from "@/components/search/card-search"
import { useAsyncAction } from "@/hooks/use-async-action"
import { useI18n } from "@/hooks/use-i18n"
import { daemonCall } from "@/lib/daemon"
import { displayQuery } from "@/lib/display-query"
import { applyLiveCardPatch } from "@/lib/feed/live-cards"
import { actions } from "@/lib/actions"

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
  const groups = createMemo(() => {
    const bySource = Map.groupBy(catalog.data ?? [], feed => feed.id.split(":", 1)[0]!)
    return Array.from(bySource, ([id, items]) => ({ id, name: items[0]!.source.title, items }))
  })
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

  async function add(feedId: string | undefined) {
    if (!feedId) return
    const boardId = props.board.id
    const preview = previewNode
    const patch = drafts().get(feedId) ?? {}
    await create.run(async () => {
      const { id: cardId } = await actions.liveCard.create({ boardId, feedId, ...patch })
      await props.onCreated({ boardId, kind: "card", id: cardId, preview })
    })
  }
  return (
    <Dialog open onOpenChange={open => !open && !create.isPending && props.onClose()}>
      <CommandDialogContent title={label()} description={i18n.t("searchFeeds")}>
        <CardSearch
          label={i18n.t("searchFeeds")}
          empty={catalog.isSuccess ? i18n.t("noFeedsFound") : undefined}
          groups={groups()}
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
          footer={selected => (
            <div hidden={!selected() && !create.error} class="shrink-0 p-(--inset-panel)">
              {create.error && <p role="alert" class="mb-2 text-sm text-destructive">{create.error}</p>}
              <Button class="w-full disabled:opacity-40" disabled={!selected() || create.isPending} onClick={() => void add(selected()?.id)}>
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
        </CardSearch>
      </CommandDialogContent>
    </Dialog>
  )
}
