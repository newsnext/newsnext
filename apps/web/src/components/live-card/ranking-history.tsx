import type { JSX } from "@solidjs/web"
import type { RankingHistoryData, RankingPosition } from "@/lib/feed/ranking-history"
import { bisector } from "d3-array"
import { scaleLinear } from "d3-scale"
import { pointer } from "d3-selection"
import { curveStepAfter, line } from "d3-shape"
import { createMemo, createSignal, Show } from "solid-js"

interface Props {
  history: RankingHistoryData | undefined
  currentPosition: number
}
const DAY_MS = 24 * 60 * 60 * 1000
const WIDTH = 280
const HEIGHT = 100
const LEFT = 32
const RIGHT = 8
const TOP = 10
const BOTTOM = 20
const findPoint = bisector<RankingPosition, number>(point => point.observedAt).right
function rankLabel(position: number): string {
  return `#${position}`
}
function timeLabel(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
}
export function RankingHistory(props: Props): JSX.Element {
  const [hovered, setHovered] = createSignal<RankingPosition | null>(null)
  const chart = createMemo(() => {
    if (!props.history)
      return null
    const now = props.history.queriedAt
    const positions = props.history.positions.filter(point => point.observedAt >= now - DAY_MS && point.observedAt <= now)
    const ranked = positions.filter((point): point is RankingPosition & {
      position: number
    } => point.position !== null)
    const first = ranked[0]
    if (!first)
      return null
    const currentPosition = props.currentPosition
    const points: RankingPosition[] = [
      ...positions.filter(point => point.observedAt >= first.observedAt),
      { observedAt: now, position: currentPosition },
    ]
    const ranks = [...ranked.map(point => point.position), currentPosition]
    const best = Math.min(...ranks)
    const worst = Math.max(...ranks)
    const x = scaleLinear().domain([first.observedAt === now ? now - 1 : first.observedAt, now]).range([LEFT, WIDTH - RIGHT])
    const y = scaleLinear().domain([best, worst]).range([TOP, HEIGHT - BOTTOM])
    const path = line<RankingPosition>()
      .defined(point => point.position !== null)
      .x(point => x(point.observedAt))
      .y(point => y(point.position ?? best))
      .curve(curveStepAfter)(points)
    return {
      now,
      currentPosition,
      points,
      first,
      best,
      worst,
      x,
      y,
      path,
    }
  })
  const activePoint = createMemo(() => {
    const point = hovered()
    if (point?.position == null || !chart()?.points.includes(point))
      return null
    return { observedAt: point.observedAt, position: point.position }
  })
  // The outgoing SVG can still render while the next item clears history.
  return (
    <Show when={chart()} keyed>
      {historyChart => (
        <section class="mt-2 w-full min-w-64 border-t border-border/60 pt-3 text-xs text-muted-foreground" aria-label="Ranking history">
          <div class="flex items-center justify-between gap-3">
            <div class="font-medium text-foreground">Rank · last 24 hours</div>
            <div class="text-lg leading-5 font-semibold text-foreground">{rankLabel(historyChart.currentPosition)}</div>
          </div>
          <svg
            viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
            class="mt-2 h-25 w-full"
            role="img"
            aria-label={`Ranking from ${rankLabel(historyChart.first.position)} at ${timeLabel(historyChart.first.observedAt)} to ${rankLabel(historyChart.currentPosition)} now. Best ${rankLabel(historyChart.best)}, worst ${rankLabel(historyChart.worst)}.`}
            onPointerMove={(event) => {
              const [pointerX] = pointer(event, event.currentTarget)
              const index = findPoint(historyChart.points, historyChart.x.invert(pointerX)) - 1
              const point = historyChart.points[index]
              setHovered(point?.position == null ? null : point)
            }}
            onPointerLeave={() => setHovered(null)}
          >
            <rect x={LEFT} y={TOP} width={WIDTH - LEFT - RIGHT} height={HEIGHT - TOP - BOTTOM} fill="transparent" />
            <line x1={LEFT} x2={WIDTH - RIGHT} y1={historyChart.y(historyChart.best)} y2={historyChart.y(historyChart.best)} stroke="currentColor" stroke-opacity="0.15" />
            {historyChart.best !== historyChart.worst && <line x1={LEFT} x2={WIDTH - RIGHT} y1={historyChart.y(historyChart.worst)} y2={historyChart.y(historyChart.worst)} stroke="currentColor" stroke-opacity="0.15" />}
            {!activePoint() && <text x={0} y={historyChart.y(historyChart.best) + 3} fill="currentColor" font-size="10">{rankLabel(historyChart.best)}</text>}
            {!activePoint() && historyChart.best !== historyChart.worst && <text x={0} y={historyChart.y(historyChart.worst) + 3} fill="currentColor" font-size="10">{rankLabel(historyChart.worst)}</text>}
            {historyChart.path && <path d={historyChart.path ?? undefined} fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="text-foreground" />}
            <circle cx={historyChart.x(historyChart.now)} cy={historyChart.y(historyChart.currentPosition)} r="3.5" fill="currentColor" class="text-foreground" />
            <Show when={activePoint()} keyed>
              {point => (
                <g pointer-events="none" class="text-foreground">
                  <line x1={LEFT} x2={historyChart.x(point.observedAt)} y1={historyChart.y(point.position)} y2={historyChart.y(point.position)} stroke="currentColor" stroke-opacity="0.4" stroke-dasharray="3 3" />
                  <line x1={historyChart.x(point.observedAt)} x2={historyChart.x(point.observedAt)} y1={historyChart.y(point.position)} y2={HEIGHT - BOTTOM} stroke="currentColor" stroke-opacity="0.4" stroke-dasharray="3 3" />
                  <circle cx={historyChart.x(point.observedAt)} cy={historyChart.y(point.position)} r="4" fill="currentColor" />
                  <text x={0} y={historyChart.y(point.position) + 3} fill="currentColor" font-size="10">{rankLabel(point.position)}</text>
                  <text x={historyChart.x(point.observedAt)} y={HEIGHT - 3} text-anchor={historyChart.x(point.observedAt) < LEFT + 24 ? "start" : historyChart.x(point.observedAt) > WIDTH - RIGHT - 24 ? "end" : "middle"} fill="currentColor" font-size="10">
                    {timeLabel(point.observedAt)}
                  </text>
                </g>
              )}
            </Show>
            {!activePoint() && <text x={LEFT} y={HEIGHT - 3} fill="currentColor" font-size="10">{timeLabel(historyChart.first.observedAt)}</text>}
            {!activePoint() && <text x={WIDTH - RIGHT} y={HEIGHT - 3} text-anchor="end" fill="currentColor" font-size="10">Now</text>}
          </svg>
        </section>
      )}
    </Show>
  )
}
