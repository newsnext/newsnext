import type { JSX } from "@solidjs/web"
import type { ParameterSettingsProps } from "@/components/card-shell/settings/parameter-settings"
import type { LiveCardMetadata } from "@/lib/feed"
import type { LiveCardViewModel } from "@/types/feed"
import { feedText } from "@newsnext/sdk/models"
import { createMemo } from "solid-js"
import { CardMetadataSettings } from "@/components/card-shell/settings/metadata-settings"
import { ParameterSettings } from "@/components/card-shell/settings/parameter-settings"
import { FeedNetworkDetails } from "../feed-network-details"

export interface LiveCardEditFormProps extends Omit<ParameterSettingsProps, "params" | "compact"> {
  draft: boolean
  definitionReady?: boolean
  definitionState?: JSX.Element
  feed: LiveCardViewModel
  onResetFeedMeta?: () => Promise<void> | void
  onSaveFeedMeta: (meta: LiveCardMetadata) => Promise<void> | void
  onPreviewMetadataChange?: (meta: LiveCardMetadata | null) => void
}
export function LiveCardEditForm(props: LiveCardEditFormProps): JSX.Element {
  const feed = createMemo(() => props.feed)
  return (
    <div class="divide-y divide-border/50 text-sm">
      {props.definitionState}
      {props.definitionReady !== false && (
        <ParameterSettings compact params={feed().params} draftFeedParams={props.draftFeedParams} hasFeedParams={props.hasFeedParams} hasFeedParamChanges={props.hasFeedParamChanges} feedParamValidation={props.feedParamValidation} onFeedParamChange={props.onFeedParamChange} onSaveFeedParams={props.onSaveFeedParams} onResetFeedParams={props.onResetFeedParams} onDiscardFeedParams={props.onDiscardFeedParams} />
      )}
      <CardMetadataSettings compact metadata={{ ...props.feed.metadata, title: feedText(props.feed.metadata.title) || feed().source.title }} onSave={metadata => props.onSaveFeedMeta({ ...metadata, title: metadata.title === undefined ? undefined : [metadata.title] })} onReset={props.onResetFeedMeta} onPreviewMetadataChange={metadata => props.onPreviewMetadataChange?.(metadata ? { ...metadata, title: metadata.title === undefined ? undefined : [metadata.title] } : null)} enableCustomColor={false} />
      {props.definitionReady !== false && (
        <FeedNetworkDetails feed={props.feed} initiallyOpen={props.draft} />
      )}
    </div>
  )
}
