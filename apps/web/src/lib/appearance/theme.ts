import { isThemeColor } from "@newsnext/sdk/models"
import { isDesktop, setDesktopAppearance } from "../desktop/index"
import { syncBrowserTheme } from "./browser-theme"

export const THEME_COLOR_KEY = "newsnext-theme-color"
export const THEME_MODE_KEY = "newsnext-theme-mode"
export type ThemeMode = "light" | "dark" | "system"
let desktopAppearance: ThemeMode | undefined
export function handleThemeSwitch(color: string): void {
  const root = document.documentElement
  if (!isThemeColor(color))
    return
  Array.from(root.classList).forEach((cssClass) => {
    if (cssClass !== color && isThemeColor(cssClass))
      root.classList.remove(cssClass)
  })
  if (!root.classList.contains(color))
    root.classList.add(color)
  if (localStorage.getItem(THEME_COLOR_KEY) !== color) {
    localStorage.setItem(THEME_COLOR_KEY, color)
  }
  syncBrowserTheme()
}
const prefersDark = (): boolean => {
  return window.matchMedia?.("(prefers-color-scheme: dark)")?.matches ?? false
}
export function handleThemeModeSwitch(mode: ThemeMode): void {
  if (typeof document === "undefined")
    return
  const root = document.documentElement
  const isDark = mode === "dark" || (mode === "system" && prefersDark())
  root.classList.toggle("dark", isDark)
  root.style.colorScheme = isDark ? "dark" : "light"
  syncBrowserTheme()
  if (isDesktop() && desktopAppearance !== mode) {
    desktopAppearance = mode
    void setDesktopAppearance(mode).catch((error) => {
      desktopAppearance = undefined
      console.error(error)
    })
  }
}
