import type { WidgetMetadata } from "@newsnext/sdk/models"
import type { JSX } from "@solidjs/web"
import { createEffect, createMemo, createSignal, deep, snapshot } from "solid-js"
import { CardColorSelector } from "@/components/card-shell/settings/card-color-selector"
import { EditableImage, EditableInput, Info } from "@/components/card-shell/settings/fields"
import { CardSettingsSection } from "@/components/card-shell/settings/settings-section"
import { ParamField } from "./param-field"
import { useI18n } from "@/hooks/use-i18n"

interface CardMetadataSettingsProps {
  displayTitle?: string
  widget?: boolean
  liveCardPreset?: boolean
  metadata: WidgetMetadata
  onPreviewMetadataChange?: (metadata: WidgetMetadata | null) => void
  onSave: (metadata: WidgetMetadata) => Promise<void> | void
  onReset?: () => Promise<void> | void
  enableCustomColor?: boolean
}
export function CardMetadataSettings(props: CardMetadataSettingsProps): JSX.Element {
  const i18n = useI18n()
  const [draft, setDraft] = createSignal<WidgetMetadata | null>(null)
  createEffect(() => [snapshot(deep(draft())), props.onPreviewMetadataChange] as const, ([currentDraft, currentOnPreviewMetadataChange]) => {
    currentOnPreviewMetadataChange?.(currentDraft)
  })
  const isEditing = createMemo(() => draft() !== null)
  const current = createMemo(() => ({ ...props.metadata, ...draft() }))
  const isDirty = createMemo(() => draft() !== null && Object.keys(draft()!).some(key => draft()![key as keyof WidgetMetadata] !== props.metadata[key as keyof WidgetMetadata]))
  return (
    <CardSettingsSection
      title={props.displayTitle ?? i18n.t("cardDisplay")}
      editLabel={i18n.t("editMetadata")}
      editing={isEditing()}
      dirty={isDirty()}
      errorMessage={i18n.t("saveCardFailed")}
      onEdit={() => setDraft({})}
      onCancel={() => setDraft(null)}
      onSave={async () => {
        if (!draft())
          return
        await props.onSave(draft()!)
        setDraft(null)
      }}
      onReset={props.onReset
        ? async () => {
          await props.onReset!()
          setDraft(null)
        }
        : undefined}
    >
      <Info label={i18n.t("title")}>
        <EditableInput label={i18n.t("title")} text={current().title ?? ""} editable={isEditing()} onChange={title => setDraft(previous => ({ ...previous, title }))} />
      </Info>
      {(isEditing() || current().desc) && (
        <Info label={i18n.t("description")}>
          <EditableInput label={i18n.t("description")} text={current().desc ?? ""} editable={isEditing()} onChange={desc => setDraft(previous => ({ ...previous, desc }))} />
        </Info>
      )}
      {(isEditing() || current().home) && (
        <Info label={i18n.t("home")}>
          <EditableInput label={i18n.t("home")} text={current().home ?? ""} editable={isEditing()} onChange={home => setDraft(previous => ({ ...previous, home }))} />
        </Info>
      )}
      {(isEditing() || current().badge) && (
        <Info label={i18n.t("badge")}>
          <EditableImage label={i18n.t("badge")} src={current().badge ?? ""} alt={`${current().title ?? ""} badge`} rounded editable={isEditing()} onChange={badge => setDraft(previous => ({ ...previous, badge }))} />
        </Info>
      )}
      {props.widget && (isEditing() || current().icon) && (
        <Info label={i18n.t("widgetIconUrl")}>
          <EditableInput label={i18n.t("widgetIconUrl")} text={current().icon ?? ""} editable={isEditing()} onChange={icon => setDraft(previous => ({ ...previous, icon }))} />
        </Info>
      )}
      {props.liveCardPreset && (
        <ParamField
          param={{ type: "select", title: i18n.t("widgetPresentation"), default: "auto", values: [
            { value: "auto", label: i18n.t("widgetAutomatic") },
            { value: "list", label: i18n.t("widgetList") },
            { value: "ranking", label: i18n.t("widgetRanking") },
          ] }}
          editable={isEditing()}
          value={current().presentation}
          onChange={(presentation) => {
            if (presentation === "auto" || presentation === "ranking" || presentation === "list")
              setDraft(previous => ({ ...previous, presentation }))
          }}
        />
      )}
      {(props.enableCustomColor ?? true) && (
        <Info label={i18n.t("themeColor")}>
          <CardColorSelector value={current().color ?? "slate"} editable={isEditing()} onValueChange={color => setDraft(previous => ({ ...previous, color }))} />
        </Info>
      )}
    </CardSettingsSection>
  )
}
