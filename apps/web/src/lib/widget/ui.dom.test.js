/** @jest-environment happy-dom */
import { afterEach, expect, it, vi } from "bun:test"
import "./ui.js"

afterEach(() => document.body.replaceChildren())

async function mount(tag, props) {
  const el = Object.assign(document.createElement(tag), props)
  document.body.append(el)
  await el.updateComplete
  return el
}

it("retains option types, exposes the selection and emits only changes", async () => {
  const el = await mount("nn-segmented", { label: "Speed", options: [1, { label: "2×", value: 2 }], value: 1 })
  const change = vi.fn()
  el.addEventListener("change", change)
  const buttons = el.shadowRoot.querySelectorAll("button")
  buttons[0].click()
  buttons[1].click()
  await el.updateComplete
  expect(change).toHaveBeenCalledOnce()
  expect(el.value).toBe(2)
  expect(buttons[1].getAttribute("aria-pressed")).toBe("true")
})

it("bounds the stepper, keeps the prefix and labels each action", async () => {
  const el = await mount("nn-stepper", { label: "Octave", prefix: "C", min: 2, max: 3, value: 2, increase: "Up" })
  const [down, up] = el.shadowRoot.querySelectorAll("button")
  expect(down.disabled).toBe(true)
  expect(up.getAttribute("aria-label")).toBe("Up")
  up.click()
  await el.updateComplete
  expect(el.value).toBe(3)
  expect(up.disabled).toBe(true)
  expect(el.shadowRoot.querySelector("output").textContent).toBe("C3")
})

it("reports numeric slider and text input values on the control", async () => {
  for (const [tag, value] of [["nn-slider", 32], ["nn-input", "Text"]]) {
    const el = await mount(tag, { label: "Field" })
    const input = el.shadowRoot.querySelector("input")
    const listener = vi.fn(event => event.currentTarget.value)
    el.addEventListener("input", listener)
    el.addEventListener("change", listener)
    input.value = String(value)
    input.dispatchEvent(new Event("input", { bubbles: true, composed: true }))
    input.dispatchEvent(new Event("change", { bubbles: true }))
    expect(listener.mock.results.map(result => result.value)).toEqual([value, value])
  }
})

it("renders text safely and respects disabled buttons", async () => {
  const metric = await mount("nn-metric", { label: "News", value: "<b>42</b>" })
  expect(metric.shadowRoot.querySelector("strong").textContent).toBe("<b>42</b>")
  const button = await mount("nn-button", { label: "Save", disabled: true })
  expect(button.shadowRoot.querySelector("button").disabled).toBe(true)
})
