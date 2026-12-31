import type { JSX } from "@solidjs/web"
import type { LiveCardMetadata, LiveCardPatch } from "@/lib/feed"
import type { LiveCardViewModel } from "@/types/feed"
import type { LiveCardTarget } from "../index"
import { feedText } from "@newsnext/sdk/models"
import { createMemo } from "solid-js"
import { CardMetadataSettings } from "@/components/card-shell/settings/metadata-settings"
import { ParameterSettings } from "@/components/card-shell/settings/parameter-settings"
import { CardPermissions } from "@/components/card-shell/settings/permissions"
import { actions } from "@/lib/actions"

interface LiveCardEditFormProps {
  target: LiveCardTarget
  definitionReady: boolean
  definitionState?: JSX.Element
  feed: LiveCardViewModel
  onPreviewMetadataChange?: (meta: Pick<LiveCardMetadata, "badge" | "home"> | null) => void
}
export function LiveCardEditForm(props: LiveCardEditFormProps): JSX.Element {
  const save = async (patch: LiveCardPatch) => {
    const target = props.target
    if (target.kind === "draft") return target.onPatchChange(patch)
    await actions.liveCard.configure({ cardId: target.id, ...patch })
  }
  const resetParams = async () => {
    const target = props.target
    if (target.kind === "draft") return target.onPatchChange({ params: {} })
    if (Object.keys(props.feed.paramsValue ?? {}).length)
      await actions.liveCard.configure({ cardId: target.id, params: null })
  }
  const resetMetadata = createMemo(() => {
    const target = props.target
    if (target.kind === "card")
      return async () => {
        await actions.liveCard.configure({ cardId: target.id, metadata: null })
      }
  })
  return (
    <>
      {props.definitionState}
      {props.definitionReady && (
        <ParameterSettings params={props.feed.params} initialValues={props.feed.paramsValue} onSave={params => save({ params })} onReset={resetParams} />
      )}
      <CardMetadataSettings
        defaults={{
          title: feedText(props.feed.feedMetadata.title) || props.feed.source.title,
          badge: props.feed.feedMetadata.icon ?? "",
          home: props.feed.feedMetadata.url ?? "",
          desc: props.feed.feedMetadata.description ?? "",
        }}
        metadata={{ ...props.feed.metadata, title: feedText(props.feed.metadata.title) || props.feed.source.title }}
        onSave={({ title, ...fields }) => save({ metadata: title === undefined ? fields : { ...fields, title: [title] } })}
        onReset={resetMetadata()}
        onPreviewMetadataChange={props.onPreviewMetadataChange}
      />
      {props.definitionReady && (
        <CardPermissions feed={props.feed} target={props.target.kind === "card" ? props.target : undefined} initiallyOpen={props.target.kind === "draft"} />
      )}
    </>
  )
}
