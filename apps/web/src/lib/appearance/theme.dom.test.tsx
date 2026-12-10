/** @jest-environment happy-dom */
import { afterEach, expect, it, vi } from "bun:test"
import { handleThemeModeSwitch } from "./theme"

afterEach(() => {
  vi.unstubAllGlobals()
  document.documentElement.classList.remove("dark")
  document.documentElement.style.removeProperty("color-scheme")
})

it("follows the system appearance and applies explicit theme preferences", () => {
  let dark = false
  vi.stubGlobal("matchMedia", () => ({ matches: dark }))
  handleThemeModeSwitch("system")
  expect(document.documentElement.classList.contains("dark")).toBe(false)
  dark = true
  handleThemeModeSwitch("system")
  expect(document.documentElement.classList.contains("dark")).toBe(true)
  handleThemeModeSwitch("light")
  expect(document.documentElement.classList.contains("dark")).toBe(false)
  handleThemeModeSwitch("dark")
  expect(document.documentElement.classList.contains("dark")).toBe(true)
  expect(document.documentElement.style.colorScheme).toBe("dark")
})
