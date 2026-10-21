import type { SourceText } from "@newsnext/sdk/models"
import type { ReactNode } from "react"
import type { CardDragHandleRef } from "@/components/card-shell/card-header"
import type { RankingHistorySource } from "@/lib/ranking-history"
import type { LiveCardViewModel, NewsItem } from "@/typings/source"
import { Button } from "@newsnext/ui/components/button"
import { useMemo, useState } from "react"
import { CardShell } from "@/components/card-shell"
import { CardHeader, CardHeaderActionButton } from "@/components/card-shell/card-header"
import { CardContentBackground, CardContentTransition } from "@/components/card-shell/card-refresh"
import { useI18n } from "@/hooks/use-i18n"
import { useSourceIcon } from "@/hooks/use-source-icon"
import { useSourceMarkScales } from "@/hooks/use-source-mark-scales"
import {
  PhInfoDuotone,
} from "../icons/ph"
import { LiveCardItems } from "./card-items"
import {
  SourceErrorState,
  SourceLoginState,
  SourceStatusMessage,
  SourceStatusPattern,
} from "./card-source-state"
import { LiveCardIdentityContext } from "./live-card-identity-context"

interface LiveCardFrontProps {
  source: LiveCardViewModel
  items: NewsItem[]
  annotations?: SourceText[]
  rankingHistory?: RankingHistorySource
  isContentFetching: boolean
  sourceErrorMessage?: string
  sourceLoginUrl?: string
  sourceRecovery?: ReactNode
  onRefresh: () => void
  onFlip?: () => void
  actions?: ReactNode
  dragHandleRef?: CardDragHandleRef
}

interface LiveCardFrontContentProps {
  items: NewsItem[]
  annotations?: SourceText[]
  rankingHistory?: LiveCardFrontProps["rankingHistory"]
  markScale?: number
  providerTitle: string
  presentationType?: LiveCardViewModel["metadata"]["type"]
  scrollElement: HTMLDivElement | null
  sourceErrorMessage?: string
  sourceLoginUrl?: string
  sourceRecovery?: ReactNode
  onRefresh: () => void
}

function LiveCardFrontContent({
  items,
  annotations,
  rankingHistory,
  markScale,
  providerTitle,
  presentationType,
  scrollElement,
  sourceErrorMessage,
  sourceLoginUrl,
  sourceRecovery,
  onRefresh,
}: LiveCardFrontContentProps) {
  if (!items.length && sourceRecovery) {
    return <div className="flex min-h-56 items-center justify-center px-4">{sourceRecovery}</div>
  }
  if (!items.length && sourceLoginUrl) {
    return (
      <SourceLoginState
        providerTitle={providerTitle}
        loginUrl={sourceLoginUrl}
      />
    )
  }

  if (!items.length && sourceErrorMessage) {
    return (
      <SourceErrorState
        onRefresh={onRefresh}
      />
    )
  }

  return (
    <LiveCardItems
      items={items}
      annotations={annotations}
      rankingHistory={rankingHistory}
      markScale={markScale}
      presentationType={presentationType}
      scrollElement={scrollElement}
    />
  )
}

export function LiveCardFront({
  source,
  items,
  annotations,
  rankingHistory,
  isContentFetching,
  sourceErrorMessage,
  sourceLoginUrl,
  sourceRecovery,
  onRefresh,
  onFlip,
  actions,
  dragHandleRef,
}: LiveCardFrontProps) {
  const { t } = useI18n()
  const { provider } = source
  const { badge, desc, home, title } = source.metadata
  const icon = useSourceIcon(source)
  const identity = useMemo(() => ({
    badge,
    icon,
    titleParts: source.titleParts,
    name: title || provider.title,
    color: provider.color,
  }), [badge, icon, provider.color, provider.title, title, source.titleParts])
  const [scrollElement, setScrollElement] = useState<HTMLDivElement | null>(null)
  const markScaleGroups = useMemo(
    () => [{ items, sourceKey: source.id }],
    [items, source.id],
  )
  const markScale = useSourceMarkScales(markScaleGroups).get(source.id)
  const sourceStatusMessage = sourceLoginUrl
    ? t("logInToContinue", { provider: provider.title })
    : sourceErrorMessage

  return (
    <CardShell header={(
      <CardHeader
        badge={badge}
        desc={desc}
        home={home}
        icon={icon}
        titleParts={source.titleParts}
        providerTitle={provider.title}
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
        {sourceStatusMessage && !items.length && (
          <SourceStatusPattern icon={icon} />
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
                annotations={annotations}
                rankingHistory={rankingHistory}
                markScale={markScale}
                providerTitle={provider.title}
                presentationType={source.metadata.type}
                scrollElement={scrollElement}
                sourceErrorMessage={sourceErrorMessage}
                sourceLoginUrl={sourceLoginUrl}
                sourceRecovery={sourceRecovery}
                onRefresh={onRefresh}
              />
            </LiveCardIdentityContext>
          </CardContentTransition>
        </div>
        {sourceStatusMessage && (
          <SourceStatusMessage
            message={sourceStatusMessage}
            action={items.length > 0
              ? sourceRecovery ?? (
                <Button
                  type="button"
                  variant="outline"
                  tone="theme"
                  size="xs"
                  onClick={sourceLoginUrl ? () => window.open(sourceLoginUrl, "_blank") : onRefresh}
                >
                  {sourceLoginUrl ? t("logIn") : t("retry")}
                </Button>
              )
              : undefined}
          />
        )}
      </div>
    </CardShell>
  )
}
