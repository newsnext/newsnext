import { afterEach, expect, it, vi } from "vitest"

const native = vi.hoisted(() => ({ appearance: vi.fn().mockResolvedValue(undefined) }))
vi.mock("../desktop", () => ({ isDesktop: () => true, setDesktopAppearance: native.appearance }))

const { handleThemeModeSwitch } = await import("./swith-theme")

afterEach(() => {
  vi.unstubAllGlobals()
  document.documentElement.classList.remove("dark")
})

it("mirrors preference changes without feeding system appearance events back to native", () => {
  let dark = false
  vi.stubGlobal("matchMedia", () => ({ matches: dark }))
  handleThemeModeSwitch("system")
  expect(document.documentElement.classList.contains("dark")).toBe(false)
  dark = true
  handleThemeModeSwitch("system")
  expect(document.documentElement.classList.contains("dark")).toBe(true)
  expect(native.appearance).toHaveBeenCalledTimes(1)
  handleThemeModeSwitch("light")
  expect(document.documentElement.classList.contains("dark")).toBe(false)
  handleThemeModeSwitch("dark")
  handleThemeModeSwitch("dark")
  expect(document.documentElement.classList.contains("dark")).toBe(true)
  expect(native.appearance.mock.calls.map(([mode]) => mode)).toEqual(["system", "light", "dark"])
})
