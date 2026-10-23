import type { CardDragHandleRef } from "@/components/card-shell/card-header"
import type { FeedParamValidationState } from "@/components/card-shell/settings/parameter-settings"
import type { LiveCardMetadata } from "@/lib/feed"
import type { LiveCardViewModel } from "@/typings/feed"
import { feedText } from "@newsnext/sdk/models"
import { useState } from "react"
import { CardBackContent, CardShell } from "@/components/card-shell"
import { CardHeader, CardHeaderActionButton } from "@/components/card-shell/card-header"
import { PhArrowCircleLeftDuotone } from "@/components/icons/ph"
import { useFeedIcon } from "@/hooks/use-feed-icon"
import { DeleteLiveCardButton, LiveCardBoardSelect } from "./actions"
import { LiveCardEditForm } from "./edit-form"

export interface LiveCardBackProps {
  feed: LiveCardViewModel
  target:
    | { kind: "card", cardId: string }
    | { kind: "draft" }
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

export function LiveCardBack({
  feed,
  target,
  draftFeedParams,
  hasFeedParams,
  hasFeedParamChanges,
  feedParamValidation,
  onFeedParamChange,
  onSaveFeedParams,
  onResetFeedParams,
  onDiscardFeedParams,
  onSaveFeedMeta,
  onResetFeedMeta,
  onFlip,
  dragHandleRef,
}: LiveCardBackProps) {
  const { source } = feed
  const { badge, desc, home, title } = feed.metadata
  const [previewMetadata, setPreviewMetadata] = useState<LiveCardMetadata | null>(null)
  const previewTitle = feedText(previewMetadata?.title ?? title)
  const previewBadge = previewMetadata?.badge ?? badge
  const previewDesc = previewMetadata?.desc ?? desc
  const previewHome = previewMetadata?.home ?? home
  const icon = useFeedIcon({
    source,
    metadata: { home: previewHome },
  })

  return (
    <CardShell
      header={(
        <CardHeader
          badge={previewBadge}
          desc={previewDesc}
          home={previewHome}
          icon={icon}
          sourceTitle={source.title}
          title={previewTitle}
          dragHandleRef={dragHandleRef}
          actions={(
            <>
              {target.kind === "card" && <DeleteLiveCardButton id={target.cardId} />}
              <CardHeaderActionButton
                onClick={(e) => {
                  e.stopPropagation()
                  onFlip()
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
        {target.kind === "card" && <LiveCardBoardSelect id={target.cardId} />}
        <LiveCardEditForm
          feed={feed}
          draftFeedParams={draftFeedParams}
          hasFeedParams={hasFeedParams}
          hasFeedParamChanges={hasFeedParamChanges}
          feedParamValidation={feedParamValidation}
          onFeedParamChange={onFeedParamChange}
          onSaveFeedParams={onSaveFeedParams}
          onResetFeedParams={onResetFeedParams}
          onDiscardFeedParams={onDiscardFeedParams}
          onSaveFeedMeta={onSaveFeedMeta}
          onResetFeedMeta={onResetFeedMeta}
          onPreviewMetadataChange={setPreviewMetadata}
        />
      </CardBackContent>
    </CardShell>
  )
}
