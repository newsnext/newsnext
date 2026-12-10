/** @jest-environment happy-dom */
import type { ApplicationState } from "@newsnext/application/transport"
import { createDefaultPersistedSettings } from "@newsnext/application/settings/persisted-settings"
import { afterEach, beforeEach, expect, it, vi } from "bun:test"
import { createApplicationDataFixture } from "@/test/application-data"
import { ApplicationStateStore } from "../application-state"

import { syncAppIcon } from "./app-icon"
import { handleThemeSwitch } from "./theme"

let link: HTMLLinkElement
let fallback: HTMLLinkElement

beforeEach(() => {
  fallback = document.createElement("link")
  fallback.rel = "icon"
  fallback.type = "image/png"
  fallback.setAttribute("sizes", "96x96")
  fallback.href = "/icon/red.png"
  document.head.append(fallback)
  link = document.createElement("link")
  link.rel = "icon"
  link.type = "image/svg+xml"
  link.href = "/icon/red.svg"
  document.head.append(link)
})

afterEach(() => {
  link.remove()
  fallback.remove()
  document.documentElement.classList.remove("blue", "green")
  localStorage.clear()
})

it("keeps the shared browser icon across Board theme changes", () => {
  syncAppIcon("purple")
  expect(link.getAttribute("href")).toBe("/icon/purple.svg")
  expect(link.type).toBe("image/svg+xml")
  handleThemeSwitch("green")
  expect(link.getAttribute("href")).toBe("/icon/purple.svg")
  syncAppIcon("blue")
  expect(link.getAttribute("href")).toBe("/icon/blue.svg")
  handleThemeSwitch("blue")
  expect(link.getAttribute("href")).toBe("/icon/blue.svg")
  expect(fallback.getAttribute("href")).toBe("/icon/red.png")
  expect(fallback.type).toBe("image/png")
  expect(fallback.getAttribute("sizes")).toBe("96x96")
})

it("keeps the newest shared icon and refreshes it after reconnecting", async () => {
  const state: ApplicationState = { revision: 1, data: createApplicationDataFixture(), settings: createDefaultPersistedSettings() }
  const read = vi.fn().mockResolvedValue(state)
  const store = new ApplicationStateStore({ read })
  store.subscribe(() => syncAppIcon(store.snapshot.settings.appearance.appIconColor))
  await store.refresh()
  expect(link.getAttribute("href")).toBe("/icon/red.svg")
  const purple = structuredClone(state)
  purple.revision = 3
  purple.settings.appearance.appIconColor = "purple"
  store.receive(purple)
  store.receive(state)
  expect(link.getAttribute("href")).toBe("/icon/purple.svg")
  const next = structuredClone(purple)
  next.revision = 4
  next.settings.appearance.appIconColor = "teal"
  read.mockResolvedValueOnce(next)
  await store.refreshAfterPendingRead()
  expect(link.getAttribute("href")).toBe("/icon/teal.svg")
})
