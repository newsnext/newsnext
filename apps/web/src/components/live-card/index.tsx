import type { JSX } from "@solidjs/web"
import type { CardDragHandleRef } from "@/components/card-shell/card-header"
import type { BoardItemTarget } from "@/lib/board/board-item"
import type { LiveCardPatch } from "@/lib/feed"
import type { LiveCardViewModel } from "@/types/feed"
import { Button } from "@newsnext/ui/components/button"
import { useScrollProgressContext } from "@newsnext/ui/components/scroll-progress-context"
import { cn } from "@newsnext/ui/lib/utils"
import { CardFrame } from "@/components/card-shell/card-frame"
import { FeedImageProvider } from "@/components/feed-image-provider"
import { useCardActivity } from "@/hooks/use-card-activity"
import { useI18n } from "@/hooks/use-i18n"
import { useLiveCardRenderModel } from "@/hooks/use-live-card-render-model"
import { isLoopbackDaemon } from "@/lib/daemon"
import { openSettings } from "@/lib/settings/navigation"
import { LiveCardBack } from "./card-back"
import { LiveCardFront } from "./card-front"

export type LiveCardTarget = BoardItemTarget<"card"> | {
  kind: "draft"
  onPatchChange: (patch: LiveCardPatch) => void
}
export interface LiveCardProps {
  feed: LiveCardViewModel
  target: LiveCardTarget
  active?: boolean
  /** Only the dialog-portal search preview bypasses viewport deferral. */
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
      return props.target.kind === "card" ? props.target.id : undefined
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
  const renderModel = props.renderModel
  return (
    <FeedImageProvider feedId={renderModel.feed.feedId} browserConnectionId={renderModel.feed.browserConnectionId} active={props.active}>
      <CardFrame
        color={renderModel.feed.source.color}
        dragHandleRef={props.dragHandleRef}
        front={face => (
          <LiveCardFront
            feed={renderModel.feed}
            items={renderModel.items}
            rankingHistory={props.target.kind === "card" && renderModel.historyParams && renderModel.historyVersion !== undefined
              ? {
                  cardId: props.target.id,
                  feedVersion: renderModel.historyVersion,
                  params: renderModel.historyParams,
                }
              : undefined}
            isContentFetching={renderModel.isContentFetching}
            canRefresh={!renderModel.isDefinitionMissing}
            feedErrorMessage={renderModel.feedErrorMessage}
            feedLoginUrl={renderModel.feedLoginUrl}
            feedRecovery={renderModel.isBrowserUnavailable
              ? props.target.kind === "card" && renderModel.feed.browserConnectionId
                ? <Button variant="secondary" size="sm" onClick={face.flip}>{i18n.t("switchBrowserExtension")}</Button>
                : isLoopbackDaemon()
                  ? <Button variant="secondary" size="sm" onClick={() => void openSettings("browser")}>{i18n.t("openOptions")}</Button>
                  : <span class="text-xs text-muted-foreground">{i18n.t("settingsOnHost")}</span>
              : undefined}
            onRefresh={() => void renderModel.refetch()}
            onFlip={face.flip}
            dragHandleRef={face.dragHandleRef}
          />
        )}
        back={face => (
          <LiveCardBack
            feed={renderModel.feed}
            active={face.active && props.active}
            definitionMissing={renderModel.isDefinitionMissing}
            refresh={props.target.kind === "card" && !renderModel.isDefinitionMissing ? renderModel : undefined}
            updatedAt={renderModel.fetchedAt}
            refreshError={renderModel.feedErrorMessage}
            target={props.target}
            onFlip={face.flip}
            dragHandleRef={face.dragHandleRef}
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
  const { active, visibility } = useCardActivity(props.visibilityRef ?? ref, () => props.active ?? true, {
    get eager() {
      return props.eager
    },
    root: scrollProgress.rootScrollContainerRef,
    margin: "200px",
    retainForMs: 60_000,
  })
  // Cards render in Boards and Radar dialogs with different parent typography.
  return (
    <div ref={setRef} class={cn("h-125 w-100 select-none font-sans text-xs font-normal leading-4.5 tracking-normal text-foreground", props.class)}>
      {((props.eager ?? false) || visibility.retained) && (
        <LiveCardData
          {...props}
          active={active()}
          deferInitialSnapshot={props.visibilityRef !== undefined && visibility.initiallyVisible === true}
        />
      )}
    </div>
  )
}
