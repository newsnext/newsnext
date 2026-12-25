import type { BrowserConnectionsStatus } from "@newsnext/sdk/models"
import type { BoardItemTarget } from "@/lib/board/board-item"
import { Select, SelectContent, SelectTrigger, SelectValue } from "@newsnext/ui/components/select"
import { createMemo } from "solid-js"
import { useAsyncAction } from "@/hooks/use-async-action"
import { useBrowserConnection } from "@/hooks/use-browser-connection"
import { useI18n } from "@/hooks/use-i18n"
import { actions } from "@/lib/actions"
import { connectionLabel } from "@/lib/browser-connection"
import { applicationData } from "@/store/board"

function browserOptions(status: BrowserConnectionsStatus | undefined, binding: string | undefined, followDefault: string, offline: string) {
  const browsers = status?.browsers ?? []
  const options = browsers.map((item) => {
    const { id, browser, connected } = item
    const label = connectionLabel(item, browsers.some(other => other.id !== id && other.browser === browser))
    return { value: id, label: connected ? label : `${label} · ${offline}`, disabled: !connected }
  })
  if (status && binding && !options.some(option => option.value === binding))
    options.push({ value: binding, label: `${binding.slice(0, 8)} · ${offline}`, disabled: true })
  const selected = options.find(option => option.value === status?.defaultBrowserConnectionId)
  return [{ value: "", label: selected ? `${followDefault} · ${selected.label}` : followDefault }, ...options]
}

export function CardBrowserSelect(props: { target: BoardItemTarget }) {
  const i18n = useI18n()
  const connection = useBrowserConnection()
  const action = useAsyncAction(() => i18n.t("switchBrowserFailed"))
  const binding = () => {
    const { kind, id } = props.target
    const data = applicationData()
    return (kind === "card" ? data.liveCards[id] : data.liveWidgets[id])?.browserConnectionId
  }
  const options = createMemo(() => browserOptions(connection.data, binding(), i18n.t("followDefaultBrowser"), i18n.t("browserOffline")))
  const change = (value: string) => {
    if (value === (binding() ?? "")) return
    const { kind, id } = props.target
    const browserConnectionId = value || null
    void action.run(async () => {
      if (kind === "card")
        await actions.liveCard.configure({ cardId: id, browserConnectionId, patch: {} })
      else
        await actions.liveWidget.configure({ liveWidgetId: id, browserConnectionId, patch: {} })
    })
  }
  return (
    <>
      {options().length > 1 && (
        <Select variant="inline" alignItemWithTrigger={false} value={binding() ?? ""} options={options()} onValueChange={change} disabled={action.isPending || connection.data?.readonly}>
          <SelectTrigger class="w-fit min-w-0 max-w-3/4 gap-1 px-1 text-xs text-foreground" aria-label={i18n.t("browserExtension")}>
            <SelectValue class="truncate" />
          </SelectTrigger>
          <SelectContent align="end" />
        </Select>
      )}
      {action.error && <span role="alert" class="text-xs text-destructive">{action.error}</span>}
    </>
  )
}
