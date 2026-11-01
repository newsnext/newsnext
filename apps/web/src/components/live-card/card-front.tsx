import type { JSX } from "@solidjs/web"
import type { CardDragHandleRef } from "@/components/card-shell/card-header"
import type { RankingHistoryFeed } from "@/lib/ranking-history"
import type { LiveCardViewModel, NewsItem } from "@/typings/feed"
import { Button } from "@newsnext/ui/components/button"
import { createMemo, createSignal } from "solid-js"
import { CardShell } from "@/components/card-shell"
import { CardHeader, CardHeaderActionButton } from "@/components/card-shell/card-header"
import { CardContentBackground, CardContentTransition } from "@/components/card-shell/card-refresh"
import { useFeedIcon } from "@/hooks/use-feed-icon"
import { useFeedMarkScales } from "@/hooks/use-feed-mark-scales"
import { useI18n } from "@/hooks/use-i18n"
import { useLoadedPictures } from "@/hooks/use-loaded-pictures"
import { PhInfoDuotone } from "../icons/ph"
import { FeedErrorState, FeedLoginState, FeedStatusMessage, FeedStatusPattern } from "./card-feed-state"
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
  feedRecovery?: JSX.Element
  onRefresh: () => void
  onFlip?: () => void
  actions?: JSX.Element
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
  feedRecovery?: JSX.Element
  onRefresh: () => void
}
function LiveCardFrontContent(props: LiveCardFrontContentProps) {
  return <>{!props.items.length && props.feedRecovery ? <div class="flex min-h-56 items-center justify-center px-4">{props.feedRecovery}</div> : <>{!props.items.length && props.feedLoginUrl ? (<FeedLoginState sourceTitle={props.sourceTitle} loginUrl={props.feedLoginUrl} />) : <>{!props.items.length && props.feedErrorMessage ? (<FeedErrorState onRefresh={props.onRefresh} disabled={!props.canRefresh} />) : (<LiveCardItems items={props.items} rankingHistory={props.rankingHistory} markScale={props.markScale} presentationType={props.presentationType} scrollElement={props.scrollElement} />)}</>}</>}</>
}
export function LiveCardFront(props: LiveCardFrontProps) {
  const i18n = useI18n()
  const feed = createMemo(() => props.feed)
  const metadata = createMemo(() => props.feed.metadata)
  const icon = useFeedIcon(() => props.feed)
  const headerImages = useLoadedPictures(() => [icon(), metadata().badge])
  const identity = { get badge() {
    return metadata().badge
  }, get icon() {
    return icon()
  }, get collection() {
    return props.feed.feedMetadata
  }, get loadedPictures() {
    return headerImages.pictures
  }, get title() {
    const title = metadata().title
    return title?.length ? title : [feed().source.title]
  }, get color() {
    return feed().source.color
  } }
  const [scrollElement, setScrollElement] = createSignal<HTMLDivElement | null>(null)
  const markScaleGroups = createMemo(() => [{ items: props.items, feedKey: props.feed.id }])
  const markScales = useFeedMarkScales(() => markScaleGroups())
  const markScale = createMemo(() => markScales().get(props.feed.id))
  const feedStatusMessage = createMemo(() => props.feedLoginUrl
    ? i18n.t("logInToContinue", { source: feed().source.title })
    : props.feedErrorMessage)
  return (
    <CardShell header={(
      <CardHeader
        badge={metadata().badge}
        desc={metadata().desc}
        home={metadata().home}
        icon={icon()}
        onImageStatusChange={headerImages.onImageStatusChange}
        sourceTitle={feed().source.title}
        title={metadata().title}
        dragHandleRef={props.dragHandleRef}
        actions={props.actions ?? (props.onFlip
          ? (
              <CardHeaderActionButton onClick={props.onFlip} aria-label={i18n.t("showLiveCardDetails")}>
                <PhInfoDuotone />
              </CardHeaderActionButton>
            )
          : undefined)}
      />
    )}
    >
      {/* Content */}
      <div class="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl">
        <CardContentBackground isFetching={props.isContentFetching} />
        {feedStatusMessage() && !props.items.length && (<FeedStatusPattern icon={icon()} />)}
        <div ref={setScrollElement} onPointerDown={event => event.stopPropagation()} class="relative min-h-0 flex-1 overflow-y-auto px-2 py-2">
          <CardContentTransition isFetching={props.isContentFetching}>
            <LiveCardIdentityContext value={identity}>
              <LiveCardFrontContent items={props.items} rankingHistory={props.rankingHistory} markScale={markScale()} sourceTitle={feed().source.title} presentationType={props.feed.metadata.type} scrollElement={scrollElement()} feedErrorMessage={props.feedErrorMessage} feedLoginUrl={props.feedLoginUrl} feedRecovery={props.feedRecovery} onRefresh={props.onRefresh} canRefresh={props.canRefresh ?? true} />
            </LiveCardIdentityContext>
          </CardContentTransition>
        </div>
        {feedStatusMessage() && (
          <FeedStatusMessage
            message={feedStatusMessage()}
            action={props.items.length > 0 && (props.canRefresh ?? true)
              ? props.feedRecovery ?? (
                <Button type="button" variant="outline" tone="theme" size="xs" onClick={props.feedLoginUrl ? () => window.open(props.feedLoginUrl, "_blank") : props.onRefresh}>
                  {props.feedLoginUrl ? i18n.t("logIn") : i18n.t("retry")}
                </Button>
              )
              : undefined}
          />
        )}
      </div>
    </CardShell>
  )
}
