import type { LiveCardsSelection, WidgetMetadata } from "@newsnext/sdk/models"
import type { Board } from "@/lib/board"
import type { BoardItemTarget } from "@/lib/board/board-item"
import type { LocalWidgetManifest } from "./catalog/widget-manifest"
import { createSignal, For } from "solid-js"
import { CardMetadataSettings } from "@/components/card-shell/settings/metadata-settings"
import { ParameterSettings } from "@/components/card-shell/settings/parameter-settings"
import { CardPermissions } from "@/components/card-shell/settings/permissions"
import { useAsyncAction } from "@/hooks/use-async-action"
import { useI18n } from "@/hooks/use-i18n"
import { actions } from "@/lib/actions"

interface WidgetEditFormProps {
  target: BoardItemTarget<"widget">
  widget: LocalWidgetManifest
  cards: Board["nowLayer"]["liveCards"]
  selections: { key: string, title: string, all: boolean, ids: string[] }[]
  initialValues?: Record<string, unknown>
  metadata: WidgetMetadata
  onPreviewMetadataChange: (metadata: WidgetMetadata | null) => void
}

export function WidgetEditForm(props: WidgetEditFormProps) {
  const i18n = useI18n()
  const save = async (patch: Parameters<typeof actions.liveWidget.configure>[0]["patch"]) => {
    await actions.liveWidget.configure({ liveWidgetId: props.target.id, patch })
  }
  // Card selections share the patch but have their own save and reset lifetime.
  const saveParams = (params: Record<string, unknown>) => save({
    params: Object.fromEntries(Object.keys(props.widget.params ?? {}).map(key => [key, params[key] ?? null])),
  })
  return (
    <>
      <For each={props.selections} keyed={field => field.key}>
        {(field) => {
          const action = useAsyncAction(() => i18n.t("saveParametersFailed"))
          const [pending, setPending] = createSignal<LiveCardsSelection>()
          const all = () => {
            const next = pending()
            return next ? next.type === "board" : field().all
          }
          const selected = () => {
            const next = pending()
            return next?.type === "cards" ? next.cardIds : field().ids
          }
          const update = async (rule: LiveCardsSelection) => {
            setPending(rule)
            await action.run(() => save({ params: { [field().key]: rule } }))
            setPending(undefined)
          }
          return (
            <fieldset class="grid gap-1 text-sm" disabled={action.isPending}>
              <legend class="font-medium">{field().title}</legend>
              <label class="flex items-center gap-2">
                <input type="checkbox" checked={all()} onChange={event => void update(event.currentTarget.checked ? { type: "board" } : { type: "cards", cardIds: [] })} />
                {i18n.t("widgetAllCards")}
              </label>
              <For each={props.cards} keyed={card => card.cardId}>
                {card => (
                  <label class="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={all() || selected().includes(card().cardId)}
                      onChange={(event) => {
                        const id = card().cardId
                        const cardIds = event.currentTarget.checked ? [...selected(), id] : selected().filter(item => item !== id)
                        void update({ type: "cards", cardIds })
                      }}
                    />
                    {card().source.title}
                    {" · "}
                    {card().feedId}
                  </label>
                )}
              </For>
              {action.error && <p role="alert" class="text-sm text-destructive">{action.error}</p>}
            </fieldset>
          )
        }}
      </For>
      <ParameterSettings params={props.widget.params} initialValues={props.initialValues} onSave={saveParams} onReset={() => saveParams({})} />
      <CardMetadataSettings
        widget
        liveCardPreset={props.widget.view?.preset === "live-card"}
        displayTitle={i18n.t("widgetDisplay")}
        metadata={props.metadata}
        onPreviewMetadataChange={props.onPreviewMetadataChange}
        onReset={() => save({ metadata: null })}
        onSave={metadata => save({ metadata })}
      />
      {props.widget.usesBrowser && <CardPermissions target={props.target} />}
    </>
  )
}
