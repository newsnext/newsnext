/** @jest-environment happy-dom */
import { render } from "@solidjs/web"
import { flush, resolve } from "solid-js"
import { expect, it, vi } from "bun:test"
import { I18nRuntimeContext } from "@/lib/i18n"
import { RadarFixture } from "./radar"

async function settle() {
  flush()
  await resolve(() => undefined)
  flush()
}

it("changes card counts, resets selection and keeps sample creation offline", async () => {
  const fetch = vi.fn()
  vi.stubGlobal("fetch", fetch)
  const root = document.createElement("div")
  document.body.append(root)
  const dispose = render(() => <I18nRuntimeContext value={{ locale: "en", preference: "en" }}><RadarFixture /></I18nRuntimeContext>, root)
  const cards = () => root.querySelectorAll("[data-radar-card]")
  const selected = () => root.querySelector<HTMLElement>("[data-radar-active]")?.dataset.radarCard
  const countInput = () => root.querySelector<HTMLInputElement>("input[aria-label='Card count']")!
  const changeCount = async (value: number) => {
    const input = countInput()
    input.value = String(value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
    await settle()
  }
  try {
    await settle()
    expect(cards()).toHaveLength(3)
    await changeCount(12)
    expect(cards()).toHaveLength(12)
    root.querySelector<HTMLButtonElement>("button[aria-label='Previous Radar suggestion']")!.click()
    await settle()
    expect(selected()).toBe("playground:11")
    await changeCount(2)
    expect(cards()).toHaveLength(2)
    expect(selected()).toBe("playground:0")
    await changeCount(1)
    expect(cards()).toHaveLength(1)
    expect(root.querySelector("button[aria-label='Next Radar suggestion']")).toBeNull()
    const strip = root.querySelector<HTMLElement>("[data-radar-strip]")!
    expect(strip.querySelector("[data-shape-only] > .dynamic-island-surface")).toBeTruthy()
    expect(strip.classList.contains("amber")).toBe(true)
    expect(strip.inert).toBe(true)
    const scroll = strip.querySelector<HTMLElement>("[data-folder-scroll]")!
    expect(scroll.parentElement!.style.getPropertyValue("--drag-inset")).toBe("12px")
    expect(strip.querySelector("[data-card-trash]")).toBeNull()
    const [reading, research, later] = root.querySelectorAll<HTMLElement>("[data-board-folder]")
    expect(strip.style.width).toBe(`${3 * Number.parseFloat(reading!.style.width) + 4 * 12}px`)
    expect(reading!.classList.contains("amber")).toBe(true)
    expect(research!.classList.contains("blue")).toBe(true)
    expect([reading, research, later].map(board => board!.querySelector("[data-folder-count]")?.textContent)).toEqual(["128", "2", "0"])
    expect([reading, research, later].map(board => board!.querySelectorAll("[data-folder-thumbnail]").length)).toEqual([8, 2, 0])
    expect(research!.querySelector("[data-folder-name]")?.textContent).toBe("Research")
    const first = research!.querySelector<HTMLElement>("[data-folder-thumbnail]")!
    const initial = first.style.transform
    scroll.getBoundingClientRect = () => new DOMRect(100, 10, 300, 40)
    reading!.getBoundingClientRect = () => new DOMRect(100, 10, 140, 40)
    research!.getBoundingClientRect = () => new DOMRect(260, 10, 140, 40)
    const header = root.querySelector<HTMLElement>("[data-radar-active] [data-card-header]")!
    const send = (type: string, clientY: number, clientX = 200) => header.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, button: 0, clientX, clientY }))
    send("pointerdown", 42)
    send("pointermove", 30)
    await settle()
    expect(reading!.hasAttribute("data-over")).toBe(false)
    send("pointerup", 30)
    await settle()
    expect(root.querySelector("output")?.textContent).toBe("")
    send("pointerdown", 90)
    send("pointermove", 90, 100)
    await settle()
    expect(strip.inert).toBe(true)
    send("pointermove", 30)
    await settle()
    expect(strip.inert).toBe(false)
    send("pointercancel", 30)
    await settle()
    expect(strip.inert).toBe(true)
    send("pointerdown", 90)
    send("pointermove", 30)
    await settle()
    expect(reading!.hasAttribute("data-over")).toBe(true)
    research!.getBoundingClientRect = () => new DOMRect(260, 10, 140, 80)
    scroll.getBoundingClientRect = () => new DOMRect(100, 10, 300, 80)
    send("pointermove", 77, 320)
    await settle()
    expect(reading!.hasAttribute("data-over")).toBe(false)
    expect(research!.hasAttribute("data-over")).toBe(true)
    expect(first.style.transform).not.toBe(initial)
    expect(research!.querySelector("[data-folder-slot]")).toBeTruthy()
    expect(root.querySelector("output")?.textContent).toBe("")
    send("pointerup", 77, 320)
    await settle()
    expect(root.querySelector("output")?.textContent).toContain("Created Technology in Research")
    expect(fetch).not.toHaveBeenCalled()
    const reset = [...root.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Reset cards")!
    reset.click()
    await settle()
    expect(cards()).toHaveLength(1)
    expect(root.querySelector("[data-board-folder][data-over]")).toBeNull()
    expect(root.querySelector("output")?.textContent).toBe("")
  } finally {
    dispose()
    root.remove()
    vi.unstubAllGlobals()
  }
})

it("keeps the Radar backing on the rotating surfaces when opening and closing details", async () => {
  const root = document.createElement("div")
  document.body.append(root)
  const dispose = render(() => <I18nRuntimeContext value={{ locale: "en", preference: "en" }}><RadarFixture /></I18nRuntimeContext>, root)
  try {
    await settle()
    const card = root.querySelector<HTMLElement>("[data-radar-active]")!
    const flip = card.querySelector<HTMLElement>(".flip-animate")!
    for (let layer: HTMLElement | null = flip; layer; layer = layer.parentElement) {
      expect(layer.classList.contains("bg-background")).toBe(false)
      if (layer === card) break
    }
    const visibleSurface = () => flip.querySelector(".flip-animate-face[aria-hidden='false'] [data-card-surface][data-squircle]")
    const front = visibleSurface()
    expect(front).not.toBeNull()
    card.querySelector<HTMLButtonElement>("button[aria-label='Show LiveCard details']")!.click()
    await settle()
    expect(visibleSurface()).not.toBeNull()
    expect(visibleSurface()).not.toBe(front)
    card.querySelector<HTMLButtonElement>("button[aria-label='Show LiveCard front']")!.click()
    await settle()
    expect(visibleSurface()).toBe(front)
  } finally {
    dispose()
    root.remove()
  }
})
