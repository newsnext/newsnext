import type { RefObject } from "react"
import type { CardDragHandleRef } from "@/components/card-shell/card-header"
import type { LiveCardMetadata, LiveCardPatch } from "@/lib/source"
import type { LiveCardViewModel } from "@/typings/source"
import { FlipAnimate } from "@newsnext/ui/components/flip-animate"
import { useScrollProgressContext } from "@newsnext/ui/components/scroll-progress-context"
import { cn } from "@newsnext/ui/lib/utils"
import { useSetAtom } from "jotai"
import { useCallback, useRef, useState } from "react"
import { useSourceParams } from "@/hooks"
import { useInView } from "@/hooks/use-in-view"
import { useLiveCardRenderModel } from "@/hooks/use-live-card-render-model"
import { actions } from "@/lib/actions"
import { SOURCE_QUERY_OFFSCREEN_RETENTION_MS, SOURCE_QUERY_PRELOAD_MARGIN } from "@/lib/source"
import {
  resetLiveCardParamsAtom,
  setLiveCardPatchAtom,
} from "@/store/board"
import { LiveCardBack } from "./card-back"
import { LiveCardFront } from "./card-front"
import { SourceWorkerRecovery } from "./source-worker-recovery"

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
  source: LiveCardViewModel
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

function LiveCardContent({ source, target, dragHandleRef }: LiveCardProps) {
  const setLiveCardPatch = useSetAtom(setLiveCardPatchAtom)
  const resetLocalParams = useSetAtom(resetLiveCardParamsAtom)
  const [isFlipped, setIsFlipped] = useState(false)
  const [hasOpenedDetails, setHasOpenedDetails] = useState(false)
  const cardId = target.kind === "card" ? target.cardId : undefined
  const {
    source: displaySource,
    items,
    annotations,
    historyParams,
    isContentFetching,
    sourceErrorMessage,
    sourceLoginUrl,
    isWorkerUnavailable,
    refetch,
  } = useLiveCardRenderModel({ cardId, source })
  const {
    hasParams,
    draftParams,
    validation,
    isDirty,
    updateDraftParam,
    getDraftParams,
    commitParams,
    discardDraftParams,
  } = useSourceParams({
    params: displaySource.params,
    initialValues: displaySource.paramsValue,
  })
  const handleFlip = useCallback(() => {
    setHasOpenedDetails(true)
    setIsFlipped(prev => !prev)
  }, [])

  const handleSaveSourceParams = useCallback(async () => {
    const nextParams = getDraftParams()
    if (target.kind === "draft") {
      target.onPatchChange({ params: nextParams })
      commitParams(nextParams)
      return
    }

    await setLiveCardPatch({ cardId: target.cardId, patch: { params: nextParams } })
    commitParams(nextParams)
  }, [commitParams, getDraftParams, setLiveCardPatch, target])

  const handleResetSourceParams = useCallback(async () => {
    if (target.kind === "draft") {
      target.onPatchChange({ params: {} })
      commitParams({})
      return
    }

    await resetLocalParams(target.cardId)
    commitParams({})
  }, [commitParams, resetLocalParams, target])

  const handleSaveSourceMeta = useCallback(async (metadata: LiveCardMetadata) => {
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
      className={displaySource.provider.color}
    >
      <LiveCardFront
        source={displaySource}
        items={items}
        annotations={annotations}
        rankingHistory={cardId && historyParams
          ? {
              cardId,
              sourceVersion: displaySource.version,
              params: historyParams,
            }
          : undefined}
        isContentFetching={isContentFetching}
        sourceErrorMessage={sourceErrorMessage}
        sourceLoginUrl={sourceLoginUrl}
        sourceRecovery={isWorkerUnavailable && cardId && source.workerId
          ? <SourceWorkerRecovery cardId={cardId} workerId={source.workerId} />
          : undefined}
        onRefresh={() => void refetch()}
        onFlip={handleFlip}
        dragHandleRef={isFlipped ? undefined : dragHandleRef}
      />
      {/* Keep visited details mounted so flipping back preserves unfinished edits. */}
      {hasOpenedDetails && (
        <LiveCardBack
          source={displaySource}
          target={target}
          draftSourceParams={draftParams}
          hasSourceParams={hasParams}
          hasSourceParamChanges={isDirty}
          sourceParamValidation={validation}
          onSourceParamChange={updateDraftParam}
          onSaveSourceParams={handleSaveSourceParams}
          onResetSourceParams={handleResetSourceParams}
          onDiscardSourceParams={discardDraftParams}
          onSaveSourceMeta={handleSaveSourceMeta}
          onResetSourceMeta={target.kind === "card"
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
    margin: SOURCE_QUERY_PRELOAD_MARGIN,
    once: SOURCE_QUERY_OFFSCREEN_RETENTION_MS,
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
