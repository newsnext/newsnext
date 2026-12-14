/** @jest-environment happy-dom */
import { resolve } from "node:path"
import { COLORS } from "@newsnext/shared/theme"
import { expect, it } from "bun:test"

await import(resolve("apps/web/public/widgets/theme.js"))

it("accepts only host theme names and preserves unrelated root classes and styles", () => {
  const root = document.documentElement
  root.style.setProperty("--newsnext-theme-colors", COLORS.join(" "))
  root.style.setProperty("--custom-widget-color", "blue")
  root.classList.add("custom-widget")
  const send = (theme: unknown, source: MessageEventSource | null = window.parent) => {
    window.dispatchEvent(new MessageEvent("message", {
      source,
      data: { type: "newsnext.widget.theme", version: 1, theme },
    }))
  }
  try {
    for (const color of COLORS) {
      send(color)
      expect(COLORS.filter(name => root.classList.contains(name))).toEqual([color])
    }
    send("purple")
    send("teal", null)
    send("unknown")
    send("red blue")
    send({ 400: "#ffffff" })
    expect(COLORS.filter(name => root.classList.contains(name))).toEqual(["purple"])
    expect(root.classList.contains("custom-widget")).toBe(true)
    expect(root.style.getPropertyValue("--custom-widget-color")).toBe("blue")
    expect(root.style.getPropertyValue("--color-theme-400")).toBe("")
  } finally {
    root.classList.remove(...COLORS, "custom-widget")
    root.style.removeProperty("--newsnext-theme-colors")
    root.style.removeProperty("--custom-widget-color")
  }
})
