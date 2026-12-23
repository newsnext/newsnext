import { cn } from "@newsnext/ui/lib/utils"
import { createMemo } from "solid-js"
import { CardDetails } from "@/components/card-shell/card-details"
import { useI18n } from "@/hooks/use-i18n"
import { RelativeTime } from "@/hooks/use-relative-time"

interface WidgetDataStatusProps {
  hasData: boolean
  loading: boolean
  error?: string
  refreshedAt?: number
  files: string[]
  cardCount: number
}

export function WidgetDataStatus(props: WidgetDataStatusProps) {
  const i18n = useI18n()
  const status = createMemo(() => {
    if (props.error)
      return { label: i18n.t("error"), dot: "bg-destructive" }
    if (!props.hasData)
      return { label: i18n.t("widgetViewOnly"), dot: "bg-muted-foreground/60" }
    if (props.loading)
      return { label: i18n.t("widgetDataLoading"), dot: "bg-amber-500" }
    if (props.refreshedAt !== undefined)
      return { label: i18n.t("widgetDataReady"), dot: "bg-emerald-600 dark:bg-emerald-400" }
    return { label: i18n.t("widgetDataEmpty"), dot: "bg-muted-foreground/60" }
  })
  const updated = createMemo(() => props.hasData && props.refreshedAt !== undefined
    ? new Date(props.refreshedAt).toLocaleString(i18n.locale, { dateStyle: "short", timeStyle: "medium" })
    : undefined)
  return (
    <CardDetails
      title={i18n.t("widgetDataStatus")}
      keepSummary
      summary={(
        <span aria-live="polite" class="flex min-w-0 items-center gap-2">
          <span aria-hidden="true" class={cn("size-1.5 shrink-0 rounded-full", status().dot)} />
          <span class="shrink-0 font-medium text-foreground/85">{status().label}</span>
          {updated() && !props.error && !props.loading && (
            <span class="truncate" title={updated()}>
              ·
              {" "}
              <RelativeTime date={props.refreshedAt!} />
            </span>
          )}
        </span>
      )}
    >
      <div class="space-y-2 pb-3 group-data-short/widget:pb-2">
        {props.error && <p role="alert" class="curve-row clip-squircle bg-destructive/10 p-2 text-xs leading-5 wrap-anywhere">{props.error}</p>}
        <dl class="divide-y divide-foreground/5 curve-row clip-squircle bg-foreground/5 px-2 text-[0.8125rem] leading-5">
          {updated() && (
            <div class="flex justify-between gap-3 py-2 group-data-short/widget:py-1">
              <dt class="shrink-0 text-muted-foreground">{i18n.t("widgetUpdatedAt")}</dt>
              <dd class="text-right tabular-nums">{updated()}</dd>
            </div>
          )}
          {props.files.length > 0 && (
            <div class="flex justify-between gap-3 py-2 group-data-short/widget:py-1">
              <dt class="shrink-0 text-muted-foreground">{i18n.t("widgetDataFiles")}</dt>
              <dd class="min-w-0 text-right font-mono text-xs leading-5 select-text wrap-anywhere">
                {props.files.map(file => <div>{file}</div>)}
              </dd>
            </div>
          )}
          <div class="flex justify-between gap-3 py-2 group-data-short/widget:py-1">
            <dt class="shrink-0 text-muted-foreground">{i18n.t("widgetCardScope")}</dt>
            <dd class="text-right tabular-nums">{i18n.t("liveCardCount", { count: props.cardCount })}</dd>
          </div>
        </dl>
      </div>
    </CardDetails>
  )
}
