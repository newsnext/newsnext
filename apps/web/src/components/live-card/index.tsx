import type { JSX } from "@solidjs/web"
import type { CardDragHandleRef } from "@/components/card-shell/card-header"
import type { LiveCardMetadata, LiveCardPatch } from "@/lib/feed"
import type { LiveCardViewModel } from "@/types/feed"
import { Button } from "@newsnext/ui/components/button"
import { FlipAnimate } from "@newsnext/ui/components/flip-animate"
import { useScrollProgressContext } from "@newsnext/ui/components/scroll-progress-context"
import { cn } from "@newsnext/ui/lib/utils"
import { createSignal, useContext } from "solid-js"
import { FeedImageProvider } from "@/components/feed-image-provider"
import { useDocumentVisible } from "@/hooks/use-document-visible"
import { useI18n } from "@/hooks/use-i18n"
import { useInView } from "@/hooks/use-in-view"
import { useLiveCardRenderModel } from "@/hooks/use-live-card-render-model"
import { actions } from "@/lib/actions"
import { isLoopbackDaemon } from "@/lib/daemon"
import { FEED_QUERY_OFFSCREEN_RETENTION_MS, FEED_QUERY_PRELOAD_MARGIN } from "@/lib/feed"
import { openSettings } from "@/lib/settings/navigation"
import { resetLiveCardParams, setLiveCardPatch } from "@/store/board"
import { LiveCardBack } from "./card-back"
import { LiveCardFront } from "./card-front"
import { LiveCardActivityContext } from "./live-card-activity-context"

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
function LiveCardData(props: Pick<LiveCardProps, "feed" | "target" | "dragHandleRef"> & { active: boolean, deferInitialSnapshot: boolean }) {
  const renderModel = useLiveCardRenderModel({
    get active() {
      return props.active
    },
    get cardId() {
      return props.target.kind === "card" ? props.target.cardId : undefined
    },
    get feed() {
      return props.feed
    },
  })
  return (
    <>
      {(!props.deferInitialSnapshot || !renderModel.isAwaitingSnapshot) && (
        <LiveCardContent active={props.active} target={props.target} dragHandleRef={props.dragHandleRef} renderModel={renderModel} />
      )}
    </>
  )
}
function LiveCardContent(props: Pick<LiveCardProps, "target" | "dragHandleRef"> & {
  active: boolean
  renderModel: ReturnType<typeof useLiveCardRenderModel>
}) {
  const i18n = useI18n()
  const [isFlipped, setIsFlipped] = createSignal(false)
  const [hasOpenedDetails, setHasOpenedDetails] = createSignal(false)
  const renderModel = props.renderModel
  const handleFlip = () => {
    setHasOpenedDetails(true)
    setIsFlipped(prev => !prev)
  }
  const handleSaveFeedParams = async (nextParams: Record<string, unknown>) => {
    if (props.target.kind === "draft") {
      props.target.onPatchChange({ params: nextParams })
      return
    }
    await setLiveCardPatch({ cardId: props.target.cardId, patch: { params: nextParams } })
  }
  const handleResetFeedParams = async () => {
    if (props.target.kind === "draft") {
      props.target.onPatchChange({ params: {} })
      return
    }
    await resetLiveCardParams(props.target.cardId)
  }
  const handleSaveFeedMeta = async (metadata: LiveCardMetadata) => {
    if (props.target.kind === "draft") {
      props.target.onPatchChange({ metadata })
      return
    }
    await setLiveCardPatch({ cardId: props.target.cardId, patch: { metadata } })
  }
  return (
    <FeedImageProvider feedId={renderModel.feed.feedId} active={props.active}>
      <FlipAnimate
        rotate="y"
        flipped={isFlipped()}
        class={renderModel.feed.source.color}
        front={(
          <LiveCardFront
            feed={renderModel.feed}
            items={renderModel.items}
            rankingHistory={props.target.kind === "card" && renderModel.historyParams && renderModel.historyVersion !== undefined
              ? {
                  cardId: props.target.cardId,
                  feedVersion: renderModel.historyVersion,
                  params: renderModel.historyParams,
                }
              : undefined}
            isContentFetching={renderModel.isContentFetching}
            canRefresh={!renderModel.isDefinitionMissing}
            feedErrorMessage={renderModel.feedErrorMessage}
            feedLoginUrl={renderModel.feedLoginUrl}
            feedRecovery={renderModel.isBrowserUnavailable
              ? (isLoopbackDaemon()
                  ? <Button variant="secondary" size="sm" onClick={() => void openSettings("connections")}>{i18n.t("openOptions")}</Button>
                  : <span class="text-xs text-muted-foreground">{i18n.t("settingsOnHost")}</span>)
              : undefined}
            onRefresh={() => void renderModel.refetch()}
            onFlip={handleFlip}
            dragHandleRef={isFlipped() ? undefined : props.dragHandleRef}
          />
        )}
        back={hasOpenedDetails() && (
          <LiveCardBack
            feed={renderModel.feed}
            active={isFlipped() && props.active}
            definitionMissing={renderModel.isDefinitionMissing}
            target={props.target}
            onSaveFeedParams={handleSaveFeedParams}
            onResetFeedParams={handleResetFeedParams}
            onSaveFeedMeta={handleSaveFeedMeta}
            onResetFeedMeta={props.target.kind === "card"
              ? async () => {
                if (props.target.kind === "card")
                  await actions.liveCard.resetMetadata({ cardId: props.target.cardId })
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
  const layerActive = useContext(LiveCardActivityContext)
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
      {((props.eager ?? false) || visibility.retained) && (
        <LiveCardData
          {...props}
          active={layerActive() && documentVisible() && ((props.eager ?? false) || visibility.visible)}
          deferInitialSnapshot={props.visibilityRef !== undefined && visibility.initiallyVisible === true}
        />
      )}
    </div>
  )
}
