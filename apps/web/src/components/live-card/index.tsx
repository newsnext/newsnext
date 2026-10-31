import type { RefObject } from "react"
import type { CardDragHandleRef } from "@/components/card-shell/card-header"
import type { LiveCardMetadata, LiveCardPatch } from "@/lib/feed"
import type { LiveCardViewModel } from "@/typings/feed"
import { Button } from "@newsnext/ui/components/button"
import { FlipAnimate } from "@newsnext/ui/components/flip-animate"
import { useScrollProgressContext } from "@newsnext/ui/components/scroll-progress-context"
import { cn } from "@newsnext/ui/lib/utils"
import { useSetAtom } from "jotai"
import { useCallback, useRef, useState } from "react"
import { useFeedParams } from "@/hooks"
import { useI18n } from "@/hooks/use-i18n"
import { useInView } from "@/hooks/use-in-view"
import { useLiveCardRenderModel } from "@/hooks/use-live-card-render-model"
import { actions } from "@/lib/actions"
import { FEED_QUERY_OFFSCREEN_RETENTION_MS, FEED_QUERY_PRELOAD_MARGIN } from "@/lib/feed"
import { openSettings } from "@/lib/settings/navigation"
import {
  resetLiveCardParamsAtom,
  setLiveCardPatchAtom,
} from "@/store/board"
import { LiveCardBack } from "./card-back"
import { LiveCardFront } from "./card-front"

export type LiveCardTarget
  = | {
    kind: "card"
    cardId: string
  }
  | {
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
  visibilityRef?: RefObject<Element | null>
  className?: string
  nodeRef?: (node: HTMLElement | null) => void
  dragHandleRef?: CardDragHandleRef
}

function LiveCardContent({ feed, target, dragHandleRef }: LiveCardProps) {
  const { t } = useI18n()
  const setLiveCardPatch = useSetAtom(setLiveCardPatchAtom)
  const resetLocalParams = useSetAtom(resetLiveCardParamsAtom)
  const [isFlipped, setIsFlipped] = useState(false)
  const [hasOpenedDetails, setHasOpenedDetails] = useState(false)
  const cardId = target.kind === "card" ? target.cardId : undefined
  const {
    feed: displayFeed,
    items,
    historyParams,
    historyVersion,
    isDefinitionMissing,
    isContentFetching,
    feedErrorMessage,
    feedLoginUrl,
    isBrowserUnavailable,
    refetch,
  } = useLiveCardRenderModel({ cardId, feed })
  const {
    hasParams,
    draftParams,
    validation,
    isDirty,
    updateDraftParam,
    getDraftParams,
    commitParams,
    discardDraftParams,
  } = useFeedParams({
    params: displayFeed.params,
    initialValues: displayFeed.paramsValue,
  })
  const handleFlip = useCallback(() => {
    setHasOpenedDetails(true)
    setIsFlipped(prev => !prev)
  }, [])

  const handleSaveFeedParams = useCallback(async () => {
    const nextParams = getDraftParams()
    if (target.kind === "draft") {
      target.onPatchChange({ params: nextParams })
      commitParams(nextParams)
      return
    }

    await setLiveCardPatch({ cardId: target.cardId, patch: { params: nextParams } })
    commitParams(nextParams)
  }, [commitParams, getDraftParams, setLiveCardPatch, target])

  const handleResetFeedParams = useCallback(async () => {
    if (target.kind === "draft") {
      target.onPatchChange({ params: {} })
      commitParams({})
      return
    }

    await resetLocalParams(target.cardId)
    commitParams({})
  }, [commitParams, resetLocalParams, target])

  const handleSaveFeedMeta = useCallback(async (metadata: LiveCardMetadata) => {
    if (target.kind === "draft") {
      target.onPatchChange({ metadata })
      return
    }

    await setLiveCardPatch({ cardId: target.cardId, patch: { metadata } })
  }, [setLiveCardPatch, target])

  return (
    <FlipAnimate
      rotate="y"
      flipped={isFlipped}
      className={displayFeed.source.color}
    >
      <LiveCardFront
        feed={displayFeed}
        items={items}
        rankingHistory={cardId && historyParams && historyVersion !== undefined
          ? {
              cardId,
              feedVersion: historyVersion,
              params: historyParams,
            }
          : undefined}
        isContentFetching={isContentFetching}
        canRefresh={!isDefinitionMissing}
        feedErrorMessage={feedErrorMessage}
        feedLoginUrl={feedLoginUrl}
        feedRecovery={isBrowserUnavailable
          ? <Button variant="outline" size="sm" onClick={() => void openSettings("connections")}>{t("openOptions")}</Button>
          : undefined}
        onRefresh={() => void refetch()}
        onFlip={handleFlip}
        dragHandleRef={isFlipped ? undefined : dragHandleRef}
      />
      {/* Keep visited details mounted so flipping back preserves unfinished edits. */}
      {hasOpenedDetails && (
        <LiveCardBack
          feed={displayFeed}
          target={target}
          draftFeedParams={draftParams}
          hasFeedParams={hasParams}
          hasFeedParamChanges={isDirty}
          feedParamValidation={validation}
          onFeedParamChange={updateDraftParam}
          onSaveFeedParams={handleSaveFeedParams}
          onResetFeedParams={handleResetFeedParams}
          onDiscardFeedParams={discardDraftParams}
          onSaveFeedMeta={handleSaveFeedMeta}
          onResetFeedMeta={target.kind === "card"
            ? async () => {
              await actions.liveCard.resetMetadata({ cardId: target.cardId })
            }
            : undefined}
          onFlip={handleFlip}
          dragHandleRef={isFlipped ? dragHandleRef : undefined}
        />
      )}
    </FlipAnimate>
  )
}

export function LiveCard(props: LiveCardProps): React.JSX.Element {
  const { eager = false, nodeRef } = props
  const { rootScrollContainerRef } = useScrollProgressContext()
  const ref = useRef<HTMLDivElement>(null)
  const setRef = useCallback((node: HTMLDivElement | null) => {
    ref.current = node
    nodeRef?.(node)
  }, [nodeRef])

  const isInView = useInView(props.visibilityRef ?? ref, {
    root: rootScrollContainerRef,
    margin: FEED_QUERY_PRELOAD_MARGIN,
    once: FEED_QUERY_OFFSCREEN_RETENTION_MS,
  })

  // Cards render in Boards, Dialogs, and the Radar popup with different parent typography.
  return (
    <div
      ref={setRef}
      className={cn(
        "h-125 w-100 select-none font-sans text-xs font-normal leading-4.5 tracking-normal text-foreground",
        props.className,
      )}
    >
      {(eager || isInView) && (
        <LiveCardContent {...props} />
      )}
    </div>
  )
}
