/** @jest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "bun:test"
import { LineChart } from "./line-chart"

let chart: LineChart
let root: ShadowRoot
beforeEach(() => {
  chart = document.body.appendChild(new LineChart())
  root = chart.shadowRoot!
})
afterEach(() => {
  chart.remove()
  vi.unstubAllGlobals()
})

async function move(clientX: number) {
  root.querySelector("svg")!.dispatchEvent(new PointerEvent("pointermove", { clientX }))
  await chart.updateComplete
  return root.querySelector("g")?.textContent
}

it("connects linear samples, snaps to the nearest one and clears hover on replacement", async () => {
  chart.points = [{ x: 0, y: 1 }, { x: 1, y: 3 }, { x: 2, y: 2 }]
  chart.formatY = value => `$${value}`
  chart.formatX = value => `Day ${value}`
  await chart.updateComplete
  expect(root.querySelector("path")?.getAttribute("d")).toBe("M32,80L152,10L272,45")
  expect(root.querySelector("svg")?.getAttribute("aria-label")).toBe("Day 0 – Day 2, $1 – $3")
  expect(await move(135)).toContain("$3")
  expect(await move(210)).toContain("Day 1")
  chart.points = [{ x: 3, y: 9 }]
  await chart.updateComplete
  expect(root.querySelector("g")).toBeNull()
  expect(root.querySelectorAll("circle")).toHaveLength(1)
  expect(root.querySelector("circle")?.getAttribute("cy")).toBe("45")
})

it("holds the previous step until a gap, keeps isolated observations and supports inverted axes", async () => {
  chart.points = [{ x: 0, y: 4 }, { x: 1, y: null }, { x: 2, y: 2 }, { x: 3, y: 3 }]
  chart.setAttribute("curve", "step")
  chart.setAttribute("reverse-y", "")
  chart.setAttribute("end-label", "Latest")
  chart.label = "History"
  await chart.updateComplete
  expect(root.querySelector("path")?.getAttribute("d")).toBe("M32,80M192,10H272V45")
  expect(root.querySelector("svg")?.getAttribute("aria-label")).toBe("History")
  expect(root.querySelectorAll("circle")).toHaveLength(2)
  expect(await move(108)).toContain("4")
  expect(await move(145)).toBeUndefined()
  expect(await move(267)).toContain("2")
  root.querySelector("svg")!.dispatchEvent(new PointerEvent("pointerleave"))
  await chart.updateComplete
  expect(root.querySelector("g")).toBeNull()
  expect(root.querySelector("svg")?.textContent).toContain("Latest")
})

it("rejects invalid observations and recovers on new data without drawing empty series", async () => {
  for (const points of [[{ x: NaN, y: 1 }], [{ x: 2, y: 1 }, { x: 1, y: 2 }], [{ x: 1, y: Infinity }]]) {
    chart.points = points
    await chart.updateComplete
    expect(root.querySelector("[role=alert]")).toBeTruthy()
    expect(root.querySelector("svg")).toBeNull()
  }
  chart.points = [{ x: 1, y: null }]
  await chart.updateComplete
  expect(root.querySelector("[role=alert],svg")).toBeNull()
  chart.points = [{ x: 1, y: 7 }, { x: 1, y: 7 }]
  await chart.updateComplete
  expect(root.querySelector("path")?.getAttribute("d")).toBe("M272,45L272,45")
})

it("uses the available card area and releases its observer when removed", async () => {
  let resize!: (entries: { contentRect: DOMRectReadOnly }[]) => void
  const disconnect = vi.fn()
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: typeof resize) {
      resize = callback
    }

    observe() {}
    disconnect = disconnect
  })
  chart.remove()
  chart = document.body.appendChild(new LineChart())
  chart.points = [{ x: 0, y: 0 }, { x: 1, y: 1 }]
  resize([{ contentRect: new DOMRectReadOnly(0, 0, 512, 220) }])
  await chart.updateComplete
  expect(chart.shadowRoot!.querySelector("path")?.getAttribute("d")).toBe("M32,200L504,10")
  chart.remove()
  expect(disconnect).toHaveBeenCalledOnce()
})
