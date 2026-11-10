import type { JSX } from "@solidjs/web"
import type { CardDragHandleRef } from "@/components/card-shell/card-header"
import type { LiveCardMetadata, LiveCardPatch } from "@/lib/feed"
import type { LiveCardViewModel } from "@/types/feed"
import { Button } from "@newsnext/ui/components/button"
import { FlipAnimate } from "@newsnext/ui/components/flip-animate"
import { useScrollProgressContext } from "@newsnext/ui/components/scroll-progress-context"
import { cn } from "@newsnext/ui/lib/utils"
import { createMemo, createSignal } from "solid-js"
import { FeedImageProvider } from "@/components/feed-image-provider"
import { useFeedParams } from "@/hooks"
import { useDocumentVisible } from "@/hooks/use-document-visible"
import { useI18n } from "@/hooks/use-i18n"
import { useInView } from "@/hooks/use-in-view"
import { useLiveCardRenderModel } from "@/hooks/use-live-card-render-model"
import { actions } from "@/lib/actions"
import { FEED_QUERY_OFFSCREEN_RETENTION_MS, FEED_QUERY_PRELOAD_MARGIN } from "@/lib/feed"
import { openSettings } from "@/lib/settings/navigation"
import { resetLiveCardParams as storeResetLiveCardParams, setLiveCardPatch as storeSetLiveCardPatch } from "@/store/board"
import { LiveCardBack } from "./card-back"
import { LiveCardFront } from "./card-front"

export type LiveCardTarget = {
  kind: "card"
  cardId: string
} | {
  kind: "draft"
  onPatchChange: (patch: LiveCardPatch) => void
}
export interface LiveCardProps {
  feed: LiveCardViewModel
  target: LiveCardTarget
  /**
         Bypass viewport deferral. Only the dialog-portal search preview may set this
        board cards always defer.
   */
  eager?: boolean
  /** Observe the resting board slot instead of the card's animated position. */
  visibilityRef?: {
    current: Element | null
  }
  class?: string
  nodeRef?: (node: HTMLElement | null) => void
  dragHandleRef?: CardDragHandleRef
}
function LiveCardContent(props: LiveCardProps & { active: boolean }) {
  const i18n = useI18n()
  const setLiveCardPatch = storeSetLiveCardPatch
  const resetLocalParams = storeResetLiveCardParams
  const [isFlipped, setIsFlipped] = createSignal(false)
  const [hasOpenedDetails, setHasOpenedDetails] = createSignal(false)
  const cardId = createMemo(() => props.target.kind === "card" ? props.target.cardId : undefined)
  const renderModel = useLiveCardRenderModel({
    get active() {
      return props.active
    },
    get cardId() {
      return cardId()
    },
    get feed() {
      return props.feed
    },
  })
  const parameters = useFeedParams({
    get params() {
      return renderModel.feed.params
    },
    get initialValues() {
      return renderModel.feed.paramsValue
    },
  })
  const handleFlip = () => {
    setHasOpenedDetails(true)
    setIsFlipped(prev => !prev)
  }
  const handleSaveFeedParams = async () => {
    const nextParams = parameters.getDraftParams()
    if (props.target.kind === "draft") {
      props.target.onPatchChange({ params: nextParams })
      parameters.commitParams(nextParams)
      return
    }
    await setLiveCardPatch({ cardId: props.target.cardId, patch: { params: nextParams } })
    parameters.commitParams(nextParams)
  }
  const handleResetFeedParams = async () => {
    if (props.target.kind === "draft") {
      props.target.onPatchChange({ params: {} })
      parameters.commitParams({})
      return
    }
    await resetLocalParams(props.target.cardId)
    parameters.commitParams({})
  }
  const handleSaveFeedMeta = async (metadata: LiveCardMetadata) => {
    if (props.target.kind === "draft") {
      props.target.onPatchChange({ metadata })
      return
    }
    await setLiveCardPatch({ cardId: props.target.cardId, patch: { metadata } })
  }
  return (
    <FeedImageProvider feedId={props.feed.feedId} active={props.active}>
      <FlipAnimate
        rotate="y"
        flipped={isFlipped()}
        class={renderModel.feed.source.color}
        front={(
          <LiveCardFront
            feed={renderModel.feed}
            items={renderModel.items}
            rankingHistory={cardId() && renderModel.historyParams && renderModel.historyVersion !== undefined
              ? {
                  cardId: cardId()!,
                  feedVersion: renderModel.historyVersion,
                  params: renderModel.historyParams,
                }
              : undefined}
            isContentFetching={renderModel.isContentFetching}
            canRefresh={!renderModel.isDefinitionMissing}
            feedErrorMessage={renderModel.feedErrorMessage}
            feedLoginUrl={renderModel.feedLoginUrl}
            feedRecovery={renderModel.isBrowserUnavailable
              ? <Button variant="secondary" size="sm" onClick={() => void openSettings("connections")}>{i18n.t("openOptions")}</Button>
              : undefined}
            onRefresh={() => void renderModel.refetch()}
            onFlip={handleFlip}
            dragHandleRef={isFlipped() ? undefined : props.dragHandleRef}
          />
        )}
        back={hasOpenedDetails() && (
          <LiveCardBack
            feed={renderModel.feed}
            target={props.target}
            draftFeedParams={parameters.draftParams}
            hasFeedParams={parameters.hasParams}
            hasFeedParamChanges={parameters.isDirty}
            feedParamValidation={parameters.validation}
            onFeedParamChange={parameters.updateDraftParam}
            onSaveFeedParams={handleSaveFeedParams}
            onResetFeedParams={handleResetFeedParams}
            onDiscardFeedParams={parameters.discardDraftParams}
            onSaveFeedMeta={handleSaveFeedMeta}
            onResetFeedMeta={props.target.kind === "card"
              ? async () => {
                const id = cardId()
                if (id)
                  await actions.liveCard.resetMetadata({ cardId: id })
              }
              : undefined}
            onFlip={handleFlip}
            dragHandleRef={isFlipped() ? props.dragHandleRef : undefined}
          />
        )}
      />
    </FeedImageProvider>
  )
}
export function LiveCard(props: LiveCardProps): JSX.Element {
  const scrollProgress = useScrollProgressContext()
  const ref = { current: null as HTMLDivElement | null }
  const setRef = (node: HTMLDivElement | null) => {
    ref.current = node
    props.nodeRef?.(node)
  }
  const visibility = useInView(props.visibilityRef ?? ref, {
    root: scrollProgress.rootScrollContainerRef,
    margin: FEED_QUERY_PRELOAD_MARGIN,
    retainForMs: FEED_QUERY_OFFSCREEN_RETENTION_MS,
  })
  const documentVisible = useDocumentVisible()
  // Cards render in Boards and Radar dialogs with different parent typography.
  return (
    <div ref={setRef} class={cn("h-125 w-100 select-none font-sans text-xs font-normal leading-4.5 tracking-normal text-foreground", props.class)}>
      {((props.eager ?? false) || visibility.retained) && (<LiveCardContent {...props} active={documentVisible() && ((props.eager ?? false) || visibility.visible)} />)}
    </div>
  )
}
