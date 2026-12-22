import type { JSX } from "@solidjs/web"
import type { CardDragHandleRef } from "@/components/card-shell/card-header"
import type { RankingHistoryFeed } from "@/lib/feed/ranking-history"
import type { LiveCardViewModel, NewsItem } from "@/types/feed"
import { Button } from "@newsnext/ui/components/button"
import { cn } from "@newsnext/ui/lib/utils"
import { createMemo, createSignal } from "solid-js"
import { CardShell } from "@/components/card-shell"
import { CardHeader, CardHeaderActionButton } from "@/components/card-shell/card-header"
import { CardContentBackground } from "@/components/card-shell/card-refresh"
import { useFeedIcon } from "@/hooks/use-feed-icon"
import { useI18n } from "@/hooks/use-i18n"
import { PhInfoDuotone } from "../icons/ph"
import { FeedActionState, FeedErrorState, FeedStatusMessage, FeedStatusPattern } from "./card-feed-state"
import { LiveCardItems } from "./card-items"
import { FeedMarkScaleProvider } from "./feed-mark-scale"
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
export function LiveCardFront(props: LiveCardFrontProps) {
  const i18n = useI18n()
  const feed = createMemo(() => props.feed)
  const metadata = createMemo(() => props.feed.metadata)
  const icon = useFeedIcon(() => props.feed)
  const identity = { get badge() {
    return metadata().badge
  }, get icon() {
    return icon()
  }, get appOwnedIcon() {
    return !feed().source.icon
  }, get collection() {
    return props.feed.feedMetadata
  }, get title() {
    const title = metadata().title
    return title?.length ? title : [feed().source.title]
  }, get color() {
    return feed().source.color
  } }
  const [scrollElement, setScrollElement] = createSignal<HTMLDivElement | null>(null)
  function handleStatusAction() {
    if (props.feedLoginUrl) window.open(props.feedLoginUrl, "_blank", "noopener")
    else props.onRefresh()
  }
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
        appOwnedIcon={identity.appOwnedIcon}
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
      {/* A status row shares the panel clip. Otherwise the scroller owns it. */}
      <div class={cn("relative flex min-h-0 flex-1 flex-col rounded-2xl", feedStatusMessage() && "overflow-hidden")}>
        <CardContentBackground isFetching={props.isContentFetching} />
        {feedStatusMessage() && !props.items.length && (<FeedStatusPattern icon={icon()} appOwned={identity.appOwnedIcon} />)}
        <div data-slot="card-feed-scroll" ref={setScrollElement} onPointerDown={event => event.stopPropagation()} class="relative min-h-0 flex-1 overflow-y-auto p-2 last:rounded-[inherit]">
          {/* Saved content is ready to read immediately; Board entrance owns its animation. */}
          <div aria-busy={props.isContentFetching ? "true" : "false"} class="min-h-full">
            <LiveCardIdentityContext value={identity}>
              {props.items.length > 0
                ? (
                    <FeedMarkScaleProvider items={props.items} feedKey={props.feed.id}>
                      <LiveCardItems items={props.items} rankingHistory={props.rankingHistory} presentationType={props.feed.metadata.type} scrollElement={scrollElement()} />
                    </FeedMarkScaleProvider>
                  )
                : props.feedRecovery
                  ? <div class="flex min-h-56 items-center justify-center px-4">{props.feedRecovery}</div>
                  : props.feedLoginUrl
                    ? <FeedActionState label={i18n.t("logIn")} onClick={handleStatusAction} title={i18n.t("logInTo", { source: feed().source.title })} />
                    : props.feedErrorMessage
                      ? <FeedErrorState onRefresh={props.onRefresh} disabled={props.canRefresh === false} />
                      : null}
            </LiveCardIdentityContext>
          </div>
        </div>
        {feedStatusMessage() && (
          <FeedStatusMessage
            message={feedStatusMessage()}
            action={props.items.length > 0 && (props.canRefresh ?? true)
              ? props.feedRecovery ?? (
                <Button type="button" variant="secondary" size="xs" onClick={handleStatusAction}>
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
