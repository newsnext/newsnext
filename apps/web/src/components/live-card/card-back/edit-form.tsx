import type { JSX } from "@solidjs/web"
import type { ParameterSettingsProps } from "@/components/card-shell/settings/parameter-settings"
import type { LiveCardMetadata } from "@/lib/feed"
import type { LiveCardViewModel } from "@/types/feed"
import { feedText } from "@newsnext/sdk/models"
import { createMemo } from "solid-js"
import { CardMetadataSettings } from "@/components/card-shell/settings/metadata-settings"
import { ParameterSettings } from "@/components/card-shell/settings/parameter-settings"
import { useI18n } from "@/hooks/use-i18n"
import { FeedCapabilitiesDetails } from "../feed-capabilities-details"

export interface LiveCardEditFormProps extends Omit<ParameterSettingsProps, "params"> {
  definitionReady?: boolean
  definitionState?: JSX.Element
  feed: LiveCardViewModel
  onResetFeedMeta?: () => Promise<void> | void
  onSaveFeedMeta: (meta: LiveCardMetadata) => Promise<void> | void
  onPreviewMetadataChange?: (meta: LiveCardMetadata | null) => void
}
export function LiveCardEditForm(props: LiveCardEditFormProps): JSX.Element {
  const i18n = useI18n()
  const feed = createMemo(() => props.feed)
  return (
    <div class="space-y-4">
      <CardMetadataSettings metadata={{ ...props.feed.metadata, title: feedText(props.feed.metadata.title) || feed().source.title }} onSave={metadata => props.onSaveFeedMeta({ ...metadata, title: metadata.title === undefined ? undefined : [metadata.title] })} onReset={props.onResetFeedMeta} onPreviewMetadataChange={metadata => props.onPreviewMetadataChange?.(metadata ? { ...metadata, title: metadata.title === undefined ? undefined : [metadata.title] } : null)} enableCustomColor={false} />

      {props.definitionState}
      {props.definitionReady !== false && (
        <>
          <ParameterSettings params={feed().params} draftFeedParams={props.draftFeedParams} hasFeedParams={props.hasFeedParams} hasFeedParamChanges={props.hasFeedParamChanges} feedParamValidation={props.feedParamValidation} onFeedParamChange={props.onFeedParamChange} onSaveFeedParams={props.onSaveFeedParams} onResetFeedParams={props.onResetFeedParams} onDiscardFeedParams={props.onDiscardFeedParams} />
          <section class="flex flex-col pt-0.5 text-sm">
            <div class="mb-2 flex items-start justify-between">
              <span class="inline-block border-b border-border/60 pb-1 font-semibold opacity-80">{i18n.t("permissions")}</span>
            </div>
            <FeedCapabilitiesDetails capabilities={props.feed.capabilities} />
          </section>
        </>
      )}
    </div>
  )
}
