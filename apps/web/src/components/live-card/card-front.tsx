import type { ReactNode } from "react"
import type { CardDragHandleRef } from "@/components/card-shell/card-header"
import type { RankingHistoryFeed } from "@/lib/ranking-history"
import type { LiveCardViewModel, NewsItem } from "@/typings/feed"
import { Button } from "@newsnext/ui/components/button"
import { useMemo, useState } from "react"
import { CardShell } from "@/components/card-shell"
import { CardHeader, CardHeaderActionButton } from "@/components/card-shell/card-header"
import { CardContentBackground, CardContentTransition } from "@/components/card-shell/card-refresh"
import { useFeedIcon } from "@/hooks/use-feed-icon"
import { useFeedMarkScales } from "@/hooks/use-feed-mark-scales"
import { useI18n } from "@/hooks/use-i18n"
import { useLoadedPictures } from "@/hooks/use-loaded-pictures"
import {
  PhInfoDuotone,
} from "../icons/ph"
import {
  FeedErrorState,
  FeedLoginState,
  FeedStatusMessage,
  FeedStatusPattern,
} from "./card-feed-state"
import { LiveCardItems } from "./card-items"
import { LiveCardIdentityContext } from "./live-card-identity-context"

interface LiveCardFrontProps {
  feed: LiveCardViewModel
  items: NewsItem[]
  rankingHistory?: RankingHistoryFeed
  isContentFetching: boolean
  canRefresh?: boolean
  feedErrorMessage?: string
  feedLoginUrl?: string
  feedRecovery?: ReactNode
  onRefresh: () => void
  onFlip?: () => void
  actions?: ReactNode
  dragHandleRef?: CardDragHandleRef
}

interface LiveCardFrontContentProps {
  canRefresh: boolean
  items: NewsItem[]
  rankingHistory?: LiveCardFrontProps["rankingHistory"]
  markScale?: number
  sourceTitle: string
  presentationType?: LiveCardViewModel["metadata"]["type"]
  scrollElement: HTMLDivElement | null
  feedErrorMessage?: string
  feedLoginUrl?: string
  feedRecovery?: ReactNode
  onRefresh: () => void
}

function LiveCardFrontContent({
  items,
  rankingHistory,
  markScale,
  sourceTitle,
  presentationType,
  scrollElement,
  feedErrorMessage,
  feedLoginUrl,
  feedRecovery,
  onRefresh,
  canRefresh,
}: LiveCardFrontContentProps) {
  if (!items.length && feedRecovery) {
    return <div className="flex min-h-56 items-center justify-center px-4">{feedRecovery}</div>
  }
  if (!items.length && feedLoginUrl) {
    return (
      <FeedLoginState
        sourceTitle={sourceTitle}
        loginUrl={feedLoginUrl}
      />
    )
  }

  if (!items.length && feedErrorMessage) {
    return (
      <FeedErrorState
        onRefresh={onRefresh}
        disabled={!canRefresh}
      />
    )
  }

  return (
    <LiveCardItems
      items={items}
      rankingHistory={rankingHistory}
      markScale={markScale}
      presentationType={presentationType}
      scrollElement={scrollElement}
    />
  )
}

export function LiveCardFront({
  feed,
  items,
  rankingHistory,
  isContentFetching,
  canRefresh = true,
  feedErrorMessage,
  feedLoginUrl,
  feedRecovery,
  onRefresh,
  onFlip,
  actions,
  dragHandleRef,
}: LiveCardFrontProps) {
  const { t } = useI18n()
  const { source } = feed
  const { badge, desc, home, title } = feed.metadata
  const icon = useFeedIcon(feed)
  const { pictures, onImageStatusChange } = useLoadedPictures([icon, badge])
  const identity = useMemo(() => ({
    badge,
    icon,
    collection: feed.feedMetadata,
    loadedPictures: pictures,
    title: title?.length ? title : [source.title],
    color: source.color,
  }), [badge, icon, source.color, source.title, title, feed.feedMetadata, pictures])
  const [scrollElement, setScrollElement] = useState<HTMLDivElement | null>(null)
  const markScaleGroups = useMemo(
    () => [{ items, feedKey: feed.id }],
    [items, feed.id],
  )
  const markScale = useFeedMarkScales(markScaleGroups).get(feed.id)
  const feedStatusMessage = feedLoginUrl
    ? t("logInToContinue", { source: source.title })
    : feedErrorMessage

  return (
    <CardShell header={(
      <CardHeader
        badge={badge}
        desc={desc}
        home={home}
        icon={icon}
        onImageStatusChange={onImageStatusChange}
        sourceTitle={source.title}
        title={title}
        dragHandleRef={dragHandleRef}
        actions={actions ?? (onFlip
          ? (
              <CardHeaderActionButton
                onClick={onFlip}
                aria-label={t("showLiveCardDetails")}
              >
                <PhInfoDuotone />
              </CardHeaderActionButton>
            )
          : undefined)}
      />
    )}
    >
      {/* Content */}
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl">
        <CardContentBackground isFetching={isContentFetching} />
        {feedStatusMessage && !items.length && (
          <FeedStatusPattern icon={icon} />
        )}
        <div
          ref={setScrollElement}
          onPointerDown={event => event.stopPropagation()}
          className="relative min-h-0 flex-1 overflow-y-auto px-2 py-2"
        >
          <CardContentTransition isFetching={isContentFetching}>
            <LiveCardIdentityContext value={identity}>
              <LiveCardFrontContent
                items={items}
                rankingHistory={rankingHistory}
                markScale={markScale}
                sourceTitle={source.title}
                presentationType={feed.metadata.type}
                scrollElement={scrollElement}
                feedErrorMessage={feedErrorMessage}
                feedLoginUrl={feedLoginUrl}
                feedRecovery={feedRecovery}
                onRefresh={onRefresh}
                canRefresh={canRefresh}
              />
            </LiveCardIdentityContext>
          </CardContentTransition>
        </div>
        {feedStatusMessage && (
          <FeedStatusMessage
            message={feedStatusMessage}
            action={items.length > 0 && canRefresh
              ? feedRecovery ?? (
                <Button
                  type="button"
                  variant="outline"
                  tone="theme"
                  size="xs"
                  onClick={feedLoginUrl ? () => window.open(feedLoginUrl, "_blank") : onRefresh}
                >
                  {feedLoginUrl ? t("logIn") : t("retry")}
                </Button>
              )
              : undefined}
          />
        )}
      </div>
    </CardShell>
  )
}
