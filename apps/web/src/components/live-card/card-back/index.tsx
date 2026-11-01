import type { CardDragHandleRef } from "@/components/card-shell/card-header"
import type { FeedParamValidationState } from "@/components/card-shell/settings/parameter-settings"
import type { LiveCardMetadata } from "@/lib/feed"
import type { LiveCardViewModel } from "@/typings/feed"
import { feedText } from "@newsnext/sdk/models"
import { createMemo, createSignal } from "solid-js"
import { CardBackContent, CardShell } from "@/components/card-shell"
import { CardHeader, CardHeaderActionButton } from "@/components/card-shell/card-header"
import { PhArrowCircleLeftDuotone } from "@/components/icons/ph"
import { useFeedIcon } from "@/hooks/use-feed-icon"
import { useI18n } from "@/hooks/use-i18n"
import { DeleteLiveCardButton, LiveCardBoardSelect } from "./actions"
import { LiveCardEditForm } from "./edit-form"

export interface LiveCardBackProps {
  feed: LiveCardViewModel
  target: {
    kind: "card"
    cardId: string
  } | {
    kind: "draft"
  }
  draftFeedParams: Record<string, unknown>
  hasFeedParams: boolean
  hasFeedParamChanges: boolean
  feedParamValidation: FeedParamValidationState
  onFeedParamChange: (key: string, value: unknown) => void
  onSaveFeedParams: () => Promise<void> | void
  onResetFeedParams: () => Promise<void> | void
  onDiscardFeedParams: () => void
  onResetFeedMeta?: () => Promise<void> | void
  onSaveFeedMeta: (meta: LiveCardMetadata) => Promise<void> | void
  onFlip: () => void
  dragHandleRef?: CardDragHandleRef
}
export function LiveCardBack(props: LiveCardBackProps) {
  const i18n = useI18n()
  const feed = createMemo(() => props.feed)
  const metadata = createMemo(() => props.feed.metadata)
  const [previewMetadata, setPreviewMetadata] = createSignal<LiveCardMetadata | null>(null)
  const previewTitle = createMemo(() => feedText(previewMetadata()?.title ?? metadata().title))
  const previewBadge = createMemo(() => previewMetadata()?.badge ?? metadata().badge)
  const previewDesc = createMemo(() => previewMetadata()?.desc ?? metadata().desc)
  const previewHome = createMemo(() => previewMetadata()?.home ?? metadata().home)
  const icon = useFeedIcon(() => ({
    get source() {
      return feed().source
    },
    get metadata() {
      return { home: previewHome() }
    },
  }))
  return (
    <CardShell header={(
      <CardHeader
        badge={previewBadge()}
        desc={previewDesc()}
        home={previewHome()}
        icon={icon()}
        sourceTitle={feed().source.title}
        title={previewTitle()}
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
      <CardBackContent>
        {props.target.kind === "card" && <LiveCardBoardSelect id={props.target.cardId} />}
        <LiveCardEditForm feed={props.feed} draftFeedParams={props.draftFeedParams} hasFeedParams={props.hasFeedParams} hasFeedParamChanges={props.hasFeedParamChanges} feedParamValidation={props.feedParamValidation} onFeedParamChange={props.onFeedParamChange} onSaveFeedParams={props.onSaveFeedParams} onResetFeedParams={props.onResetFeedParams} onDiscardFeedParams={props.onDiscardFeedParams} onSaveFeedMeta={props.onSaveFeedMeta} onResetFeedMeta={props.onResetFeedMeta} onPreviewMetadataChange={setPreviewMetadata} />
      </CardBackContent>
    </CardShell>
  )
}
