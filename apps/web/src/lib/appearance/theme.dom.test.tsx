/** @jest-environment happy-dom */
import { afterEach, expect, it, onTestFinished, vi } from "bun:test"
import { handleThemeModeSwitch, handleThemeSwitch } from "./theme"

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

it("keeps the browser theme in sync with the body across Board and appearance changes", () => {
  const meta = document.createElement("meta")
  meta.name = "theme-color"
  const style = document.createElement("style")
  style.textContent = ".blue body { background-color: rgb(230, 238, 248) } .blue.dark body { background-color: rgb(29, 37, 47) }"
  document.head.append(meta, style)
  onTestFinished(() => {
    meta.remove()
    style.remove()
    document.documentElement.classList.remove("blue")
    localStorage.removeItem("newsnext-theme-color")
  })
  handleThemeSwitch("blue")
  expect(meta.content).toBe("rgb(230, 238, 248)")
  handleThemeModeSwitch("dark")
  expect(meta.content).toBe("rgb(29, 37, 47)")
})
