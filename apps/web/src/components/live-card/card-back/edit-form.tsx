import type { ParameterSettingsProps } from "@/components/card-shell/settings/parameter-settings"
import type { LiveCardMetadata } from "@/lib/feed"
import type { LiveCardViewModel } from "@/typings/feed"
import { feedText } from "@newsnext/sdk/models"
import { CardMetadataSettings } from "@/components/card-shell/settings/metadata-settings"
import { ParameterSettings } from "@/components/card-shell/settings/parameter-settings"
import { useI18n } from "@/hooks/use-i18n"
import { FeedCapabilitiesDetails } from "../feed-capabilities-details"

export interface LiveCardEditFormProps extends Omit<ParameterSettingsProps, "params"> {
  feed: LiveCardViewModel
  onResetFeedMeta?: () => Promise<void> | void
  onSaveFeedMeta: (meta: LiveCardMetadata) => Promise<void> | void
  onPreviewMetadataChange?: (meta: LiveCardMetadata | null) => void
}

export function LiveCardEditForm({
  feed,
  draftFeedParams,
  hasFeedParams,
  hasFeedParamChanges,
  feedParamValidation,
  onFeedParamChange,
  onSaveFeedParams,
  onResetFeedParams,
  onDiscardFeedParams,
  onSaveFeedMeta,
  onResetFeedMeta,
  onPreviewMetadataChange,
}: LiveCardEditFormProps): React.JSX.Element {
  const { t } = useI18n()
  const { params, source } = feed

  return (
    <div className="space-y-4">
      <CardMetadataSettings
        metadata={{ ...feed.metadata, title: feedText(feed.metadata.title) || source.title }}
        onSave={metadata => onSaveFeedMeta({ ...metadata, title: metadata.title === undefined ? undefined : [metadata.title] })}
        onReset={onResetFeedMeta}
        onPreviewMetadataChange={metadata => onPreviewMetadataChange?.(metadata ? { ...metadata, title: metadata.title === undefined ? undefined : [metadata.title] } : null)}
        enableCustomColor={false}
      />

      <ParameterSettings
        params={params}
        draftFeedParams={draftFeedParams}
        hasFeedParams={hasFeedParams}
        hasFeedParamChanges={hasFeedParamChanges}
        feedParamValidation={feedParamValidation}
        onFeedParamChange={onFeedParamChange}
        onSaveFeedParams={onSaveFeedParams}
        onResetFeedParams={onResetFeedParams}
        onDiscardFeedParams={onDiscardFeedParams}
      />
      <section className="flex flex-col pt-0.5 text-sm">
        <div className="mb-2 flex items-start justify-between">
          <span className="inline-block border-b border-border/60 pb-1 font-semibold opacity-80">{t("permissions")}</span>
        </div>
        <FeedCapabilitiesDetails capabilities={feed.capabilities} />
      </section>
    </div>
  )
}
