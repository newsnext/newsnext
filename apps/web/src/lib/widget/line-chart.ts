import type { PropertyValues } from "lit"
import { css, html, LitElement, nothing, svg } from "lit"

export interface LinePoint {
  x: number
  y: number | null
}

type Curve = "linear" | "step"
type Size = Pick<DOMRectReadOnly, "width" | "height">
const LEFT = 32
const TOP = 10

function project(points: readonly LinePoint[], curve: Curve, reverse: boolean, size: Size) {
  if (!Array.isArray(points)) throw new TypeError("Expected an array of points.")
  let min = Infinity
  let max = -Infinity
  let previous = -Infinity
  for (const point of points) {
    if (!Number.isFinite(point?.x) || point.x < previous)
      throw new TypeError("Points need finite x values in ascending order.")
    previous = point.x
    if (point.y === null) continue
    if (!Number.isFinite(point.y)) throw new TypeError("Expected a finite y value or null.")
    min = Math.min(min, point.y)
    max = Math.max(max, point.y)
  }
  if (min === Infinity) return
  // Use screen-sized units for text and strokes, including in wide or tall cards.
  const width = Math.max(128, size.width)
  const height = Math.max(64, size.height)
  const right = width - 8
  const bottom = height - 20
  const start = points[0]!.x
  const end = points.at(-1)!.x
  const y = (value: number) => {
    if (max === min) return (TOP + bottom) / 2
    const fraction = (value - min) / (max - min)
    return reverse ? TOP + fraction * (bottom - TOP) : bottom - fraction * (bottom - TOP)
  }
  let path = ""
  let connected = false
  const samples = points.map(({ x, y: value }) => {
    const cx = end === start ? right : LEFT + (x - start) / (end - start) * (right - LEFT)
    const cy = value === null ? null : y(value)
    if (cy !== null) {
      if (!connected) path += `M${cx},${cy}`
      else if (curve === "step") path += `H${cx}V${cy}`
      else path += `L${cx},${cy}`
    }
    connected = cy !== null
    return { x, value, cx, cy }
  })
  // A subpath with only a move command is invisible between gaps.
  const isolated = samples.filter((sample, index) => sample.cy !== null
    && index < samples.length - 1 && samples[index - 1]?.cy == null && samples[index + 1]?.cy == null)
  return { samples, isolated, min, max, y, path, start, end, width, height, right, bottom }
}

type Plot = NonNullable<ReturnType<typeof project>>

// Step charts hold the preceding value until the next observation. A null
// sample is a gap, including when moving the pointer across one.
function sampleAt(samples: Plot["samples"], x: number, curve: Curve) {
  let lo = 0
  let hi = samples.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (samples[mid]!.cx <= x) lo = mid + 1
    else hi = mid
  }
  const left = samples[lo - 1]
  const right = samples[lo]
  if (curve === "linear" && right && (!left || right.cx - x < x - left.cx)) return right
  return left
}

export class LineChart extends LitElement {
  static properties = {
    size: { state: true },
    points: { attribute: false },
    curve: {},
    reverseY: { attribute: "reverse-y", type: Boolean },
    formatX: { attribute: false },
    formatY: { attribute: false },
    endLabel: { attribute: "end-label" },
    label: {},
  }

  static styles = css`
    :host { display: block; height: 100px; min-width: 0; }
    svg { display: block; width: 100%; height: 100%; font-size: 10px; fill: currentColor; }
    line { stroke: currentColor; stroke-opacity: 0.15; }
    path { fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
    path, circle, g { color: var(--foreground, currentColor); }
    circle, text { fill: currentColor; }
    g { pointer-events: none; }
    g line { stroke-opacity: 0.4; stroke-dasharray: 3 3; }
  `

  declare points: readonly LinePoint[]
  declare curve: Curve
  declare reverseY: boolean
  declare formatX: (value: number) => string
  declare formatY: (value: number) => string
  declare endLabel?: string
  declare label?: string

  declare private size: Size
  #resize = new ResizeObserver(([entry]) => {
    if (entry?.contentRect.width && entry.contentRect.height) this.size = entry.contentRect
  })

  #plot?: Plot
  #active?: Plot["samples"][number]
  #error?: string

  constructor() {
    super()
    this.size = { width: 280, height: 100 }
    this.points = []
    this.curve = "linear"
    this.reverseY = false
    this.formatX = String
    this.formatY = String
  }

  connectedCallback() {
    super.connectedCallback()
    this.#resize.observe(this)
  }

  disconnectedCallback() {
    this.#resize.disconnect()
    this.#leave()
    super.disconnectedCallback()
  }

  protected willUpdate(changed: PropertyValues) {
    if (!changed.has("size") && !changed.has("points") && !changed.has("curve") && !changed.has("reverseY")) return
    this.#active = undefined
    this.#error = undefined
    try {
      this.#plot = project(this.points, this.curve, this.reverseY, this.size)
    } catch (error) {
      this.#plot = undefined
      this.#error = (error as Error).message
    }
  }

  #move(event: PointerEvent) {
    if (!this.#plot) return
    const element = event.currentTarget as SVGSVGElement
    const matrix = element.getScreenCTM?.()
    const x = matrix
      ? new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse()).x
      : event.clientX - element.getBoundingClientRect().left
    if (!Number.isFinite(x)) return this.#leave()
    const sample = sampleAt(this.#plot.samples, x, this.curve)
    const next = sample?.cy == null ? undefined : sample
    if (this.#active === next) return
    this.#active = next
    this.requestUpdate()
  }

  #leave() {
    if (!this.#active) return
    this.#active = undefined
    this.requestUpdate()
  }

  protected render() {
    if (this.#error) return html`<span role="alert">${this.#error}</span>`
    if (!this.#plot) return nothing
    const { samples, isolated, min, max, path, start, end, y, width, height, right, bottom } = this.#plot
    const last = samples.at(-1)!
    const point = this.#active
    const label = this.label ?? `${this.formatX(start)} – ${this.formatX(end)}, ${this.formatY(min)} – ${this.formatY(max)}`
    return html`
      <svg viewBox="0 0 ${width} ${height}" role="img" aria-label=${label}
        @pointermove=${this.#move} @pointerleave=${this.#leave} @pointercancel=${this.#leave}>
        <rect x=${LEFT} y=${TOP} width=${right - LEFT} height=${bottom - TOP} fill="transparent" />
        ${(min === max ? [min] : [min, max]).map(tick => svg`
          <line x1=${LEFT} x2=${right} y1=${y(tick)} y2=${y(tick)} />
          ${point ? nothing : svg`<text x="0" y=${y(tick) + 3}>${this.formatY(tick)}</text>`}`)}
        <path d=${path} />
        ${isolated.map(sample => svg`<circle cx=${sample.cx} cy=${sample.cy} r="2.5" />`)}
        ${last.cy === null ? nothing : svg`<circle cx=${last.cx} cy=${last.cy} r="3.5" />`}
        ${point && point.cy !== null && point.value !== null
          ? svg`
          <g>
            <line x1=${LEFT} x2=${point.cx} y1=${point.cy} y2=${point.cy} />
            <line x1=${point.cx} x2=${point.cx} y1=${point.cy} y2=${bottom} />
            <circle cx=${point.cx} cy=${point.cy} r="4" />
            <text x="0" y=${point.cy + 3}>${this.formatY(point.value)}</text>
            <text x=${point.cx} y=${height - 3} text-anchor=${point.cx < LEFT + 24 ? "start" : point.cx > right - 24 ? "end" : "middle"}>${this.formatX(point.x)}</text>
          </g>`
          : svg`
          <text x=${LEFT} y=${height - 3}>${this.formatX(start)}</text>
          <text x=${right} y=${height - 3} text-anchor="end">${this.endLabel ?? this.formatX(end)}</text>`}
      </svg>`
  }
}

customElements.define("nn-line-chart", LineChart)
