import type { JSX } from "@solidjs/web"
import type { PlacedSprite } from "d3-cloud"
import type { WordCloudRow } from "./word-cloud-data"
import type { WidgetLayoutSpan } from "@/lib/widget/widget-host"
import { LRUCache } from "@newsnext/shared/memory-cache"
import CloudLayout from "d3-cloud"
import { createEffect, createSignal, deep, For, snapshot } from "solid-js"
import { useI18n } from "@/hooks/use-i18n"

type PlacedWord = PlacedSprite<{ colorIndex: number }>
interface LayoutResult {
  words: PlacedWord[]
  transform: string
  width: number
  height: number
}
// Board visits remount the SVG. Reuse completed placements, never a canvas or a running layout.
const layouts = new LRUCache<string, LayoutResult>({ max: 8 })
const COLOR_STEPS = [500, 700, 300, 600, 400] as const
function seededRandom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 0x100000000
  }
}
function hashRows(rows: WordCloudRow[], width: number, height: number): number {
  let hash = 2166136261
  const text = `${width}:${height}:${rows.map(row => `${row.label}:${row.value}`).join("|")}`
  for (let index = 0; index < text.length; index++)
    hash = Math.imul(hash ^ text.charCodeAt(index), 16777619)
  return hash >>> 0
}
export default function WidgetWordCloud(props: {
  rows: WordCloudRow[]
  layout: WidgetLayoutSpan
}): JSX.Element {
  const i18n = useI18n()
  const containerRef = { current: null as HTMLDivElement | null }
  const [layout, setLayout] = createSignal<LayoutResult>()
  createEffect(() => [snapshot(deep(props.rows)), props.layout.width, props.layout.height] as const, ([currentRows, _width, _height]) => {
    const element = containerRef.current
    const width = Math.floor(element?.clientWidth ?? 0)
    const height = Math.floor(element?.clientHeight ?? 0)
    if (!element || width <= 0 || height <= 0)
      return
    if (!currentRows.length) {
      setLayout(undefined)
      return
    }
    const font = getComputedStyle(element).fontFamily
    const key = JSON.stringify([width, height, font, currentRows])
    const cached = layouts.get(key)
    if (cached) {
      setLayout(cached)
      return
    }
    let cancelled = false
    const values = currentRows.map(row => row.value)
    const minValue = Math.min(...values)
    const maxValue = Math.max(...values)
    const compact = height < 220
    const largest = Math.max(16, Math.min(96, width / (compact ? 7 : 5.5), height / (compact ? 3.5 : 2.6)))
    const smallest = Math.max(compact ? 8 : 10, largest * (compact ? 0.22 : 0.26))
    const words = currentRows.map((row, colorIndex) => ({
      text: row.label,
      colorIndex,
      size: minValue === maxValue ? (smallest + largest) / 2 : smallest + (Math.sqrt(row.value) - Math.sqrt(minValue)) / (Math.sqrt(maxValue) - Math.sqrt(minValue)) * (largest - smallest),
    })).sort((left, right) => right.size - left.size)
    const engine = new CloudLayout()
      .size([width, height])
      .overflow(false)
      .strategy("rectangular")
      .random(seededRandom(hashRows(currentRows, width, height)))
    const placed: PlacedWord[] = []
    let index = 0
    let frame: number
    function placeWords() {
      if (cancelled)
        return
      const started = performance.now()
      do {
        const word = words[index++]!
        const sprite = engine.getSprite(word.text, {
          datum: word,
          font,
          weight: 600,
          size: word.size,
          padding: compact ? 1 : 2,
          rotate: 0,
        })
        const result = sprite && engine.place(sprite)
        if (result)
          placed.push(result)
      } while (index < words.length && performance.now() - started < 8)
      if (index < words.length) {
        frame = requestAnimationFrame(placeWords)
        return
      }
      const bounds = engine.bounds()
      if (!bounds) {
        setLayout(undefined)
        return
      }
      const boundsWidth = Math.max(1, bounds[1].x - bounds[0].x)
      const boundsHeight = Math.max(1, bounds[1].y - bounds[0].y)
      const scale = Math.min(Math.max(1, width - 12) / boundsWidth, Math.max(1, height - 12) / boundsHeight, 1.35)
      const centerX = (bounds[0].x + bounds[1].x) / 2
      const centerY = (bounds[0].y + bounds[1].y) / 2
      const result = { words: placed, width, height, transform: `translate(${width / 2} ${height / 2}) scale(${scale}) translate(${-centerX} ${-centerY})` }
      layouts.set(key, result)
      setLayout(result)
    }
    frame = requestAnimationFrame(placeWords)
    return () => {
      cancelled = true
      cancelAnimationFrame(frame)
    }
  })
  return (
    <div
      ref={(element) => {
        containerRef.current = element
      }}
      class="min-h-0 w-full flex-1"
      aria-label={i18n.t("wordCloudAriaLabel")}
    >
      {layout() && (
        <svg class="size-full overflow-hidden" viewBox={`0 0 ${layout()!.width} ${layout()!.height}`} role="img" aria-hidden="true">
          <g transform={layout()!.transform} font-family="inherit" font-weight={600} text-anchor="middle">
            <For each={layout()!.words} keyed={false}>{word => (<text x={word().x} y={word().y} font-size={String(word().size)} fill={`var(--color-theme-${COLOR_STEPS[word().datum.colorIndex % COLOR_STEPS.length]})`}>{word().text}</text>)}</For>
          </g>
        </svg>
      )}
    </div>
  )
}
