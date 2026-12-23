import type { JSX } from "@solidjs/web"
import type { WordCloudRow } from "./word-cloud-data"
import type { WidgetLayoutSpan } from "@/lib/widget/widget-host"
import { For, lazy, Loading } from "solid-js"
import { useI18n } from "@/hooks/use-i18n"

const WidgetWordCloud = lazy(() => import("./word-cloud"))
export function WidgetWordCloudContent(props: {
  rows: WordCloudRow[]
  layout: WidgetLayoutSpan
}): JSX.Element {
  const i18n = useI18n()
  return (
    <div class="relative flex size-full min-h-0 flex-col overflow-hidden p-(--inset-panel) text-foreground" onPointerDown={event => event.stopPropagation()}>
      {props.rows.length > 0 && <Loading fallback={null}><WidgetWordCloud rows={props.rows} layout={props.layout} /></Loading>}
      {props.rows.length > 0 && (
        <table class="sr-only">
          <caption>{i18n.t("widgetDataCaption")}</caption>
          <thead>
            <tr>
              <th>{i18n.t("tableLabel")}</th>
              <th>{i18n.t("tableValue")}</th>
            </tr>
          </thead>
          <tbody>
            <For each={props.rows} keyed={false}>
              {row => (
                <tr>
                  <td>{row().label}</td>
                  <td>{row().value}</td>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      )}
    </div>
  )
}
