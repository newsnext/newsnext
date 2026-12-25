import type { JSX } from "@solidjs/web"
import type { CardRefreshProps } from "@/components/card-shell/card-back-footer"
import type { CardDragHandleRef } from "@/components/card-shell/card-header"
import type { LiveCardTarget } from "../index"
import type { LiveCardMetadata } from "@/lib/feed"
import type { LiveCardViewModel } from "@/types/feed"
import { Button } from "@newsnext/ui/components/button"
import { createMemo, createSignal } from "solid-js"
import { CardBackFace } from "@/components/card-shell/card-back-face"
import { useFeedDefinition } from "@/hooks/use-feed-definition"
import { useFeedIcon } from "@/hooks/use-feed-icon"
import { useI18n } from "@/hooks/use-i18n"
import { applyFeedDescriptor } from "@/lib/feed"
import { LiveCardEditForm } from "./edit-form"

interface LiveCardBackProps extends CardRefreshProps {
  definitionMissing: boolean
  feed: LiveCardViewModel
  target: LiveCardTarget
  onFlip: () => void
  dragHandleRef?: CardDragHandleRef
}
export function LiveCardBack(props: LiveCardBackProps) {
  return <>{props.target.kind === "card" ? <SavedLiveCardBack {...props} /> : <LiveCardBackForm {...props} definitionReady />}</>
}
function SavedLiveCardBack(props: LiveCardBackProps) {
  const i18n = useI18n()
  const definition = useFeedDefinition(() => props.feed.feedId, () => props.active && !props.definitionMissing, () => props.feed.paramsValue)
  const feed = createMemo(() => definition.data
    ? applyFeedDescriptor(props.feed, definition.data, props.feed.feedMetadata)
    : props.feed)
  return (
    <LiveCardBackForm
      {...props}
      feed={feed()}
      definitionReady={Boolean(definition.data)}
      definitionState={!props.definitionMissing && (
        definition.isError
          ? (
              <div role="alert" class="py-3 text-sm">
                <p>{definition.error instanceof Error ? definition.error.message : i18n.t("feedDefinitionUnavailable")}</p>
                <Button variant="ghost" size="sm" onClick={() => void definition.refetch()}>{i18n.t("retry")}</Button>
              </div>
            )
          : !definition.data && <div aria-busy="true" class="my-3 h-4 w-24 animate-pulse curve-mark bg-foreground/10" />
      )}
    />
  )
}
function LiveCardBackForm(props: LiveCardBackProps & { definitionReady: boolean, definitionState?: JSX.Element }) {
  const [preview, setPreview] = createSignal<Pick<LiveCardMetadata, "badge" | "home"> | null>(null)
  const icon = useFeedIcon(() => props.feed)
  return (
    <CardBackFace
      active={props.active}
      definitionId={props.feed.feedId}
      refresh={props.refresh}
      updatedAt={props.updatedAt}
      refreshError={props.refreshError}
      target={props.target.kind === "card" ? props.target : undefined}
      badge={preview()?.badge ?? props.feed.metadata.badge}
      home={preview()?.home ?? props.feed.metadata.home}
      icon={icon()}
      appOwnedIcon={!props.feed.source.icon}
      sourceTitle={props.feed.source.title}
      dragHandleRef={props.dragHandleRef}
      onFlip={props.onFlip}
    >
      <LiveCardEditForm
        target={props.target}
        definitionReady={props.definitionReady}
        definitionState={props.definitionState}
        feed={props.feed}
        onPreviewMetadataChange={setPreview}
      />
    </CardBackFace>
  )
}
