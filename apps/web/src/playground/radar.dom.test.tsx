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
    root.querySelector<HTMLButtonElement>("button[aria-label='Create LiveCard']")!.click()
    await settle()
    expect(root.querySelector("output")?.textContent).toContain("Created Technology in Morning reading")
    expect(fetch).not.toHaveBeenCalled()
    const reset = [...root.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Reset cards")!
    reset.click()
    await settle()
    expect(cards()).toHaveLength(1)
    expect(root.querySelector<HTMLButtonElement>("button[aria-label='Create LiveCard']")!.disabled).toBe(false)
    expect(root.querySelector("output")?.textContent).toBe("")
  } finally {
    dispose()
    root.remove()
    vi.unstubAllGlobals()
  }
})
