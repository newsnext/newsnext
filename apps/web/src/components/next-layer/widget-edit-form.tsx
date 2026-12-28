import type { LiveCardsSelection, WidgetMetadata } from "@newsnext/sdk/models"
import type { BoardItemTarget } from "@/lib/board/board-item"
import type { LocalWidgetManifest } from "./catalog/widget-manifest"
import { Button, buttonClassName } from "@newsnext/ui/components/button"
import { CommandDialogContent } from "@newsnext/ui/components/command"
import { Dialog, DialogClose, DialogTrigger } from "@newsnext/ui/components/dialog"
import { PhCheck, PhCircleDashed, PhMagnifyingGlass } from "@newsnext/ui/components/icons"
import { isEqual } from "es-toolkit"
import { createMemo, createSignal, For } from "solid-js"
import { CardMetadataSettings } from "@/components/card-shell/settings/metadata-settings"
import { ParameterSettings } from "@/components/card-shell/settings/parameter-settings"
import { CardPermissions } from "@/components/card-shell/settings/permissions"
import { LiveCardSearchPanel } from "@/components/search"
import { useAsyncAction } from "@/hooks/use-async-action"
import { useI18n } from "@/hooks/use-i18n"
import { actions } from "@/lib/actions"
import { applicationData } from "@/store/board"

interface WidgetEditFormProps {
  target: BoardItemTarget<"widget">
  widget: LocalWidgetManifest
  selections: { key: string, title: string, value: LiveCardsSelection }[]
  initialValues?: Record<string, unknown>
  metadata: WidgetMetadata
  onPreviewMetadataChange: (metadata: WidgetMetadata | null) => void
}

export function WidgetEditForm(props: WidgetEditFormProps) {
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
        {field => <WidgetCardPicker title={field().title} value={field().value} onSave={value => save({ params: { [field().key]: value } })} />}
      </For>
      <ParameterSettings params={props.widget.params} initialValues={props.initialValues} onSave={saveParams} onReset={() => saveParams({})} />
      <CardMetadataSettings
        widget
        liveCardPreset={!!props.widget.view}
        metadata={props.metadata}
        defaults={{ title: props.widget.title, color: props.widget.color, presentation: props.widget.view?.presentation, badge: "", icon: "", desc: "", home: "" }}
        onPreviewMetadataChange={props.onPreviewMetadataChange}
        onReset={() => save({ metadata: null })}
        onSave={metadata => save({ metadata })}
      />
      {props.widget.usesBrowser && <CardPermissions target={props.target} />}
    </>
  )
}

function WidgetCardPicker(props: {
  title: string
  value: LiveCardsSelection
  onSave: (value: LiveCardsSelection) => Promise<void>
}) {
  const i18n = useI18n()
  const action = useAsyncAction(() => i18n.t("saveParametersFailed"))
  const title = () => props.title === "LiveCards" ? i18n.t("widgetCardScope") : props.title
  const countLabel = (count: number) => i18n.t("widgetSelectedCards", { count })
  const summary = () => props.value.type === "board" ? i18n.t("widgetFollowBoard") : countLabel(props.value.cardIds.length)
  const [draft, setDraft] = createSignal<LiveCardsSelection>()
  const followsBoard = () => draft()?.type === "board"
  const selected = createMemo(() => {
    const rule = draft()
    // A card can disappear while the picker is open.
    return new Set(rule?.type === "cards" ? rule.cardIds.filter(id => applicationData().liveCards[id]?.feedId) : [])
  })
  function edit(value?: LiveCardsSelection) {
    action.resetError()
    setDraft(value)
  }
  function toggle(id: string) {
    const ids = selected()
    edit({ type: "cards", cardIds: ids.has(id) ? [...ids].filter(item => item !== id) : [...ids, id] })
  }
  const selection = {
    get label() {
      return followsBoard() ? undefined : countLabel(selected().size)
    },
    get ids() {
      return selected()
    },
    get disabled() {
      return action.isPending
    },
    onToggle: toggle,
  }
  async function confirm() {
    const value: LiveCardsSelection = followsBoard() ? { type: "board" } : { type: "cards", cardIds: [...selected()].sort() }
    if (isEqual(value, props.value) || await action.run(() => props.onSave(value))) setDraft(undefined)
  }
  return (
    <Dialog container={document.body} open={!!draft()} dismissible={!action.isPending} onOpenChange={open => edit(open ? props.value : undefined)}>
      <DialogTrigger type="button" class="group flex min-h-11 w-full cursor-pointer items-center gap-2 curve-row outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50">
        <span class="truncate font-semibold">{title()}</span>
        <span class="ml-auto truncate text-xs text-muted-foreground group-hover:text-foreground">{summary()}</span>
        <PhMagnifyingGlass class="size-3.5 shrink-0 text-muted-foreground" />
      </DialogTrigger>
      <CommandDialogContent title={title()} description={i18n.t("widgetChooseCards")}>
        <LiveCardSearchPanel
          selection={selection}
          footer={(
            <div class="shrink-0 p-(--inset-panel)">
              {action.error && <p role="alert" class="mb-2 text-sm text-destructive">{action.error}</p>}
              <div class="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  class="max-sm:px-2"
                  aria-pressed={followsBoard() ? "true" : "false"}
                  disabled={action.isPending || followsBoard()}
                  onClick={() => edit({ type: "board" })}
                >
                  {followsBoard() && <PhCheck />}
                  {i18n.t("widgetFollowBoard")}
                </Button>
                <div class="ml-auto flex items-center gap-1">
                  <DialogClose type="button" class={buttonClassName({ variant: "ghost", size: "sm", class: "hover:bg-foreground/5 max-sm:px-2" })} disabled={action.isPending}>{i18n.t("cancel")}</DialogClose>
                  <Button
                    type="button"
                    size="sm"
                    class="relative max-sm:px-2"
                    aria-busy={action.isPending ? "true" : "false"}
                    aria-label={action.isPending ? i18n.t("saving") : i18n.t("confirm")}
                    disabled={action.isPending}
                    onClick={() => void confirm()}
                  >
                    <span class={action.isPending ? "invisible" : undefined}>{i18n.t("confirm")}</span>
                    {action.isPending && <PhCircleDashed class="absolute motion-safe:animate-spin" />}
                  </Button>
                </div>
              </div>
            </div>
          )}
        />
      </CommandDialogContent>
    </Dialog>
  )
}
