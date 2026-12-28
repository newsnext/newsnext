import type { SettingsMode } from "./settings-section"
import type { WidgetMetadata } from "@newsnext/sdk/models"
import type { JSX } from "@solidjs/web"
import { createEffect, createMemo, createSignal } from "solid-js"
import { CardColorSelector } from "@/components/card-shell/settings/card-color-selector"
import { EditableImage, EditableInput, Info } from "@/components/card-shell/settings/fields"
import { CardSettingsSection } from "@/components/card-shell/settings/settings-section"
import { ParamField } from "./param-field"
import { useI18n } from "@/hooks/use-i18n"

interface CardMetadataSettingsProps {
  widget?: boolean
  liveCardPreset?: boolean
  metadata: WidgetMetadata
  defaults: WidgetMetadata
  onPreviewMetadataChange?: (metadata: WidgetMetadata | null) => void
  onSave: (metadata: WidgetMetadata) => Promise<void>
  onReset?: () => Promise<void>
}
export function CardMetadataSettings(props: CardMetadataSettingsProps): JSX.Element {
  const i18n = useI18n()
  const [mode, setMode] = createSignal<SettingsMode>("view")
  const [draft, setDraft] = createSignal<WidgetMetadata>({})
  const isEditing = () => mode() === "edit"
  const preview = createMemo(() => mode() === "view" ? null : mode() === "reset" ? props.defaults : draft())
  createEffect(() => [preview(), props.onPreviewMetadataChange] as const, ([metadata, onChange]) => {
    onChange?.(metadata)
  })
  const current = createMemo(() => mode() === "reset" ? props.defaults : { ...props.metadata, ...draft() })
  const isDirty = createMemo(() => Object.entries(draft()).some(([key, value]) => value !== props.metadata[key as keyof WidgetMetadata]))
  return (
    <CardSettingsSection
      title={i18n.t(props.widget ? "widgetDisplay" : "cardDisplay")}
      editLabel={i18n.t("editMetadata")}
      mode={mode()}
      errorMessage={i18n.t("saveCardFailed")}
      onModeChange={(next) => {
        if (next === "view") setDraft({})
        setMode(next)
      }}
      onSave={isDirty() ? () => props.onSave(draft()) : undefined}
      onReset={props.onReset}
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
          <EditableImage label={i18n.t("badge")} text={current().badge ?? ""} alt={`${current().title ?? ""} badge`} editable={isEditing()} onChange={badge => setDraft(previous => ({ ...previous, badge }))} />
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
      {props.widget && (
        <Info label={i18n.t("themeColor")}>
          <CardColorSelector value={current().color ?? "slate"} editable={isEditing()} onValueChange={color => setDraft(previous => ({ ...previous, color }))} />
        </Info>
      )}
    </CardSettingsSection>
  )
}
