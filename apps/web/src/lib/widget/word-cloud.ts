import type { PlacedSprite } from "d3-cloud"
import type { PropertyValues } from "lit"
import type { WordCloudRow } from "./word-cloud-data"
import CloudLayout from "d3-cloud"
import { css, html, LitElement, nothing, svg } from "lit"
import { parseWordCloudRows } from "./word-cloud-data"

type PlacedWord = PlacedSprite<{ colorIndex: number }>
interface LayoutResult {
  words: PlacedWord[]
  transform: string
  width: number
  height: number
}
// Cache completed placements within this document, never a canvas or a running layout.
const layouts = new Map<string, LayoutResult>()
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

function scheduleLayout(currentRows: WordCloudRow[], width: number, height: number, font: string, done: (result?: LayoutResult) => void) {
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
      done(undefined)
      return
    }
    const boundsWidth = Math.max(1, bounds[1].x - bounds[0].x)
    const boundsHeight = Math.max(1, bounds[1].y - bounds[0].y)
    const scale = Math.min(Math.max(1, width - 12) / boundsWidth, Math.max(1, height - 12) / boundsHeight, 1.35)
    const centerX = (bounds[0].x + bounds[1].x) / 2
    const centerY = (bounds[0].y + bounds[1].y) / 2
    const result = { words: placed, width, height, transform: `translate(${width / 2} ${height / 2}) scale(${scale}) translate(${-centerX} ${-centerY})` }
    done(result)
  }
  frame = requestAnimationFrame(placeWords)
  return () => {
    cancelled = true
    cancelAnimationFrame(frame)
  }
}

export class WordCloud extends LitElement {
  static properties = {
    rows: { attribute: false },
    caption: {},
    labelHeader: { attribute: "label-header" },
    valueHeader: { attribute: "value-header" },
  }

  static styles = css`
    :host { display: block; position: relative; width: 100%; height: 100%; min-height: 0; overflow: hidden; }
    svg { display: block; width: 100%; height: 100%; overflow: hidden; }
    table { position: absolute; inset: 0; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  `

  declare rows: ReadonlyArray<{ label: string | number, value: number }>
  declare caption: string
  declare labelHeader: string
  declare valueHeader: string

  #rows: WordCloudRow[] = []
  #error?: string
  #layout?: LayoutResult
  #key?: string
  #cancel?: () => void
  #resize = new ResizeObserver(() => this.requestUpdate())

  connectedCallback() {
    super.connectedCallback()
    this.#resize.observe(this)
    this.requestUpdate()
  }

  disconnectedCallback() {
    this.#resize.disconnect()
    this.#cancel?.()
    this.#cancel = undefined
    this.#key = undefined
    super.disconnectedCallback()
  }

  protected willUpdate(changed: PropertyValues<this>) {
    if (changed.has("rows")) {
      try {
        this.#rows = parseWordCloudRows(this.rows ?? [])
        this.#error = undefined
      } catch (error) {
        this.#rows = []
        this.#error = (error as Error).message
      }
    }
    if (!this.isConnected) return
    const width = this.clientWidth
    const height = this.clientHeight
    const font = getComputedStyle(this).fontFamily
    const key = JSON.stringify([width, height, font, this.#rows])
    if (key === this.#key) return
    this.#cancel?.()
    this.#cancel = undefined
    this.#key = key
    if (!this.#rows.length || !width || !height) {
      this.#layout = undefined
      return
    }
    const cached = layouts.get(key)
    if (cached) {
      layouts.delete(key)
      layouts.set(key, cached)
      this.#layout = cached
      return
    }
    this.#cancel = scheduleLayout(this.#rows, width, height, font, (result) => {
      this.#cancel = undefined
      if (result) {
        if (layouts.size >= 8) layouts.delete(layouts.keys().next().value!)
        layouts.set(key, result)
      }
      this.#layout = result
      this.requestUpdate()
    })
  }

  protected render() {
    if (this.#error) return html`<span role="alert">${this.#error}</span>`
    if (!this.#rows.length) return nothing
    const layout = this.#layout
    return html`
      ${layout
        ? html`
        <svg viewBox="0 0 ${layout.width} ${layout.height}" aria-hidden="true">
          <g transform=${layout.transform} font-family="inherit" font-weight="600" text-anchor="middle">
            ${layout.words.map(word => svg`<text x=${word.x} y=${word.y} font-size=${word.size}
              fill="var(--color-theme-${COLOR_STEPS[word.datum.colorIndex % COLOR_STEPS.length]})">${word.text}</text>`)}
          </g>
        </svg>`
        : nothing}
      <table>
        <caption>${this.caption ?? "Word cloud"}</caption>
        <thead><tr><th>${this.labelHeader ?? "Label"}</th><th>${this.valueHeader ?? "Value"}</th></tr></thead>
        <tbody>${this.#rows.map(row => html`<tr><td>${row.label}</td><td>${row.value}</td></tr>`)}</tbody>
      </table>`
  }
}

customElements.define("nn-word-cloud", WordCloud)
