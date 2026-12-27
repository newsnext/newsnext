import type { JSX } from "@solidjs/web"
import type { RankingHistoryData } from "@/lib/feed/ranking-history"
import type { LineChart, LinePoint } from "@/lib/widget/line-chart"
import { createMemo, Show } from "solid-js"
import "@/lib/widget/line-chart"

declare module "@solidjs/web/jsx-runtime" {
  namespace JSX {
    interface IntrinsicElements {
      "nn-line-chart": HTMLAttributes<LineChart> & {
        "prop:points": LineChart["points"]
        "prop:formatX"?: LineChart["formatX"]
        "prop:formatY"?: LineChart["formatY"]
        "curve"?: LineChart["curve"]
        "reverse-y"?: boolean
        "end-label"?: string
        "label"?: string
      }
    }
  }
}

const DAY_MS = 24 * 60 * 60 * 1000
function rankLabel(position: number): string {
  return `#${position}`
}
function timeLabel(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
}

export function RankingHistory(props: { history?: RankingHistoryData, currentPosition: number }): JSX.Element {
  const chart = createMemo(() => {
    const history = props.history
    if (!history) return
    const now = history.queriedAt
    const points: LinePoint[] = []
    const current = props.currentPosition
    let best = current
    let worst = current
    for (const { observedAt, position } of history.positions) {
      if (observedAt < now - DAY_MS || observedAt > now) continue
      if (position === null && !points.length) continue
      points.push({ x: observedAt, y: position })
      if (position !== null) {
        best = Math.min(best, position)
        worst = Math.max(worst, position)
      }
    }
    const first = points[0]
    if (first?.y == null) return
    points.push({ x: now, y: current })
    const label = `Ranking from ${rankLabel(first.y)} at ${timeLabel(first.x)} to ${rankLabel(current)} now. Best ${rankLabel(best)}, worst ${rankLabel(worst)}.`
    return { points, current, label }
  })

  return (
    <Show when={chart()} keyed>
      {series => (
        <section class="mt-2 w-full min-w-64 border-t border-border/60 pt-3 text-xs text-muted-foreground" aria-label="Ranking history">
          <div class="flex items-center justify-between gap-3">
            <div class="font-medium text-foreground">Rank · last 24 hours</div>
            <div class="text-lg leading-5 font-semibold text-foreground">{rankLabel(series.current)}</div>
          </div>
          <nn-line-chart
            class="mt-2"
            prop:points={series.points}
            prop:formatX={timeLabel}
            prop:formatY={rankLabel}
            curve="step"
            reverse-y
            end-label="Now"
            label={series.label}
          />
        </section>
      )}
    </Show>
  )
}
