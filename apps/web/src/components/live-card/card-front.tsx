import type { FeedCollection } from "@newsnext/sdk/models"
import type { JSX } from "@solidjs/web"
import type { CardDragHandleRef } from "@/components/card-shell/card-header"
import type { RankingHistoryFeed } from "@/lib/feed/ranking-history"
import type { LiveCardViewModel } from "@/types/feed"
import { Button } from "@newsnext/ui/components/button"
import { createMemo } from "solid-js"
import { CardFrontFace } from "@/components/card-shell/card-front-face"
import { useFeedIcon } from "@/hooks/use-feed-icon"
import { useI18n } from "@/hooks/use-i18n"
import { FeedActionState, FeedErrorState, FeedStatusPattern } from "./card-feed-state"
import { CardNewsList } from "./card-items"

interface LiveCardFrontProps {
  feed: LiveCardViewModel
  collection?: FeedCollection
  rankingHistory?: RankingHistoryFeed
  isContentFetching: boolean
  canRefresh?: boolean
  feedErrorMessage?: string
  feedLoginUrl?: string
  feedRecovery?: JSX.Element
  onRefresh: () => void
  onFlip?: () => void
  dragHandleRef?: CardDragHandleRef
}
export function LiveCardFront(props: LiveCardFrontProps) {
  const i18n = useI18n()
  const feed = createMemo(() => props.feed)
  const metadata = createMemo(() => props.feed.metadata)
  const items = createMemo(() => props.collection?.items ?? [])
  const icon = useFeedIcon(() => props.feed)
  function handleStatusAction() {
    if (props.feedLoginUrl) window.open(props.feedLoginUrl, "_blank", "noopener")
    else props.onRefresh()
  }
  const feedStatusMessage = createMemo(() => props.feedLoginUrl
    ? i18n.t("logInToContinue", { source: feed().source.title })
    : props.feedErrorMessage)
  return (
    <CardFrontFace
      kind="card"
      color={feed().source.color}
      collection={feed().feedMetadata}
      badge={metadata().badge}
      desc={metadata().desc}
      home={metadata().home}
      icon={icon()}
      appOwnedIcon={!feed().source.icon}
      sourceTitle={feed().source.title}
      title={metadata().title}
      dragHandleRef={props.dragHandleRef}
      onFlip={props.onFlip}
      fetching={props.isContentFetching}
      clipOnChild
      status={feedStatusMessage()}
      statusAction={items().length > 0 && (props.canRefresh ?? true)
        ? props.feedRecovery ?? (
          <Button type="button" variant="secondary" size="xs" onClick={handleStatusAction}>
            {props.feedLoginUrl ? i18n.t("logIn") : i18n.t("retry")}
          </Button>
        )
        : undefined}
    >
      {feedStatusMessage() && !items().length && <FeedStatusPattern />}
      <CardNewsList
        blockedCount={props.collection?.blockedCount}
        feedKey={props.feed.id}
        fetching={props.isContentFetching}
        items={items()}
        rankingHistory={props.rankingHistory}
        presentationType={props.feed.metadata.type ?? props.collection?.kind}
        fallback={props.feedRecovery
          ? <div class="flex min-h-56 items-center justify-center px-4">{props.feedRecovery}</div>
          : props.feedLoginUrl
            ? <FeedActionState label={i18n.t("logIn")} onClick={handleStatusAction} title={i18n.t("logInTo", { source: feed().source.title })} />
            : props.feedErrorMessage
              ? <FeedErrorState onRefresh={props.onRefresh} disabled={props.canRefresh === false} />
              : null}
      />
    </CardFrontFace>
  )
}
