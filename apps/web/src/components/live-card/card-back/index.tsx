import type { JSX } from "@solidjs/web"
import type { CardDragHandleRef } from "@/components/card-shell/card-header"
import type { LiveCardMetadata } from "@/lib/feed"
import type { LiveCardViewModel } from "@/types/feed"
import { Button } from "@newsnext/ui/components/button"
import { createMemo, createSignal } from "solid-js"
import { CardBackContent, CardShell } from "@/components/card-shell"
import { CardHeader, CardHeaderActionButton } from "@/components/card-shell/card-header"
import { PhArrowCircleLeftDuotone } from "@/components/icons/ph"
import { useFeedDefinition } from "@/hooks/use-feed-definition"
import { useFeedIcon } from "@/hooks/use-feed-icon"
import { useFeedParams } from "@/hooks/use-feed-params"
import { useI18n } from "@/hooks/use-i18n"
import { applyFeedDescriptor } from "@/lib/feed"
import { DeleteLiveCardButton, LiveCardBoardSelect } from "./actions"
import { CardId, formatCardId } from "./card-id"
import { LiveCardEditForm } from "./edit-form"

export interface LiveCardBackProps {
  active: boolean
  definitionMissing: boolean
  feed: LiveCardViewModel
  target: {
    kind: "card"
    cardId: string
  } | {
    kind: "draft"
  }
  onSaveFeedParams: (params: Record<string, unknown>) => Promise<void> | void
  onResetFeedParams: () => Promise<void> | void
  onResetFeedMeta?: () => Promise<void> | void
  onSaveFeedMeta: (meta: LiveCardMetadata) => Promise<void> | void
  onFlip: () => void
  dragHandleRef?: CardDragHandleRef
}
export function LiveCardBack(props: LiveCardBackProps) {
  return <>{props.target.kind === "card" ? <SavedLiveCardBack {...props} /> : <LiveCardBackForm {...props} />}</>
}
function SavedLiveCardBack(props: LiveCardBackProps) {
  const i18n = useI18n()
  const definition = useFeedDefinition(() => props.feed.feedId, () => props.active && !props.definitionMissing)
  const feed = createMemo(() => definition.data
    ? applyFeedDescriptor(props.feed, definition.data, props.feed.feedMetadata)
    : props.feed)
  return (
    <LiveCardBackForm
      {...props}
      feed={feed()}
      definitionReady={Boolean(definition.data)}
      definitionState={!props.definitionMissing && (
        definition.isError
          ? (
              <div role="alert" class="py-3 text-sm">
                <p>{definition.error instanceof Error ? definition.error.message : i18n.t("feedDefinitionUnavailable")}</p>
                <Button variant="ghost" size="sm" onClick={() => void definition.refetch()}>{i18n.t("retry")}</Button>
              </div>
            )
          : !definition.data && <div aria-busy="true" class="my-3 h-4 w-24 animate-pulse rounded bg-foreground/10" />
      )}
    />
  )
}
function LiveCardBackForm(props: LiveCardBackProps & { definitionReady?: boolean, definitionState?: JSX.Element }) {
  const i18n = useI18n()
  const feed = createMemo(() => props.feed)
  const parameters = useFeedParams({
    get params() {
      return feed().params
    },
    get initialValues() {
      return props.feed.paramsValue
    },
  })
  const saveParams = async () => {
    const next = parameters.getDraftParams()
    await props.onSaveFeedParams(next)
    parameters.commitParams(next)
  }
  const resetParams = async () => {
    await props.onResetFeedParams()
    parameters.commitParams({})
  }
  const metadata = createMemo(() => props.feed.metadata)
  const [previewMetadata, setPreviewMetadata] = createSignal<LiveCardMetadata | null>(null)
  const previewBadge = createMemo(() => previewMetadata()?.badge ?? metadata().badge)
  const previewHome = createMemo(() => previewMetadata()?.home ?? metadata().home)
  const icon = useFeedIcon(feed)
  const cardId = createMemo(() => props.target.kind === "card" ? formatCardId(feed().feedId, props.target.cardId) : undefined)
  return (
    <CardShell header={(
      <CardHeader
        badge={previewBadge()}
        home={previewHome()}
        icon={icon()}
        appOwnedIcon={!feed().source.icon}
        sourceTitle={feed().source.title}
        heading={props.target.kind === "card" ? <LiveCardBoardSelect id={props.target.cardId} /> : <span class="text-base font-bold">{i18n.t("cardDisplay")}</span>}
        dragHandleRef={props.dragHandleRef}
        actions={(
          <>
            {props.target.kind === "card" && <DeleteLiveCardButton id={props.target.cardId} />}
            <CardHeaderActionButton
              aria-label={i18n.t("showLiveCardFront")}
              onClick={(e) => {
                e.stopPropagation()
                props.onFlip()
              }}
            >
              <PhArrowCircleLeftDuotone />
            </CardHeaderActionButton>
          </>
        )}
      />
    )}
    >
      <CardBackContent contentClass="flex min-h-full flex-col px-4 py-1">
        <LiveCardEditForm
          draft={props.target.kind === "draft"}
          definitionReady={props.definitionReady}
          definitionState={props.definitionState}
          feed={feed()}
          draftFeedParams={parameters.draftParams}
          hasFeedParams={parameters.hasParams}
          hasFeedParamChanges={parameters.isDirty}
          feedParamValidation={parameters.validation}
          onFeedParamChange={parameters.updateDraftParam}
          onSaveFeedParams={saveParams}
          onResetFeedParams={resetParams}
          onDiscardFeedParams={parameters.discardDraftParams}
          onSaveFeedMeta={props.onSaveFeedMeta}
          onResetFeedMeta={props.onResetFeedMeta}
          onPreviewMetadataChange={setPreviewMetadata}
        />
        {cardId() && (
          <footer class="mt-auto border-t border-border/50 py-1">
            <CardId id={cardId()!} />
          </footer>
        )}
      </CardBackContent>
    </CardShell>
  )
}
