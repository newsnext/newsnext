/** @jest-environment happy-dom */
import type { FeedDescriptor } from "@newsnext/sdk/models"
import type { LocalWidgetManifest } from "@/components/next-layer/catalog/widget-manifest"
import { render } from "@solidjs/web"
import { flush, resolve } from "solid-js"
import { expect, it, vi } from "bun:test"
import { CardPermissions } from "@/components/card-shell/settings/permissions"
import { WidgetEditForm } from "@/components/next-layer/widget-edit-form"

const mocks = vi.hoisted(() => ({ card: vi.fn(), widget: vi.fn() }))
vi.mock("@/hooks/use-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock("@/lib/actions", () => ({ actions: { liveCard: { configure: mocks.card }, liveWidget: { configure: mocks.widget } } }))
vi.mock("@/store/board", () => ({ applicationData: () => ({ liveCards: { card: {} }, liveWidgets: { widget: { browserConnectionId: "removed-profile" } } }) }))
vi.mock("@/hooks/use-browser-connection", () => ({
  useBrowserConnection: () => ({ data: {
    defaultBrowserConnectionId: "personal",
    browsers: [
      ...["personal", "work"].map(id => ({ id, browser: "chrome", name: id === "work" ? "My job" : undefined, connected: true })),
      { id: "gaming", browser: "opera-gx", connected: true },
    ],
  } }),
}))

const card = { kind: "card", id: "card", boardId: "board" } as const
const feed: FeedDescriptor = { id: "example:feed", version: 1, source: { title: "Example", color: "blue" }, network: [{ host: "example.com", transport: "extension.fetch" }], metadata: {} }
const widget: LocalWidgetManifest = { id: "example", title: "Example", color: "blue", usesBrowser: true, hasData: true, dataRevision: "one", viewRevision: "one", width: 2, height: 2, minWidth: 2, minHeight: 1 }
function WidgetSettings(props: { widget: LocalWidgetManifest }) {
  return <WidgetEditForm target={{ kind: "widget", id: "widget", boardId: "board" }} widget={props.widget} cards={[]} selections={[]} metadata={{}} onPreviewMetadataChange={() => {}} />
}

async function settle() {
  flush()
  await resolve(() => undefined)
  flush()
  await Promise.resolve()
}

it("omits the picker on direct routes, drafts and Widgets without extension use", async () => {
  const root = document.createElement("div")
  const dispose = render(() => (
    <>
      <CardPermissions target={card} feed={{ ...feed, network: [{ host: "example.com" }], imageProxy: [{ host: "images.test", transport: "direct" }] }} />
      <CardPermissions feed={feed} initiallyOpen />
      <WidgetSettings widget={{ ...widget, usesBrowser: false }} />
    </>
  ), root)
  try {
    await settle()
    expect(root.querySelector("[aria-label=browserExtension]")).toBeNull()
  } finally {
    dispose()
  }
})

it("places the picker on the Network row for rendering and extension-backed images", async () => {
  const root = document.createElement("div")
  const dispose = render(() => (
    <>
      <CardPermissions target={card} feed={{ ...feed, network: [{ host: "example.com", transport: "extension.render" }] }} />
      <CardPermissions target={card} feed={{ ...feed, network: [], imageProxy: [{ host: "images.test", transport: "extension.fetch" }] }} />
    </>
  ), root)
  try {
    await settle()
    expect(root.querySelector("summary [aria-label=browserExtension]")).toBeNull()
    const pickers = root.querySelectorAll("dt [aria-label=browserExtension]")
    expect(pickers).toHaveLength(2)
    for (const picker of pickers) expect(picker.closest("dt")?.textContent).toContain("networkTargets")
  } finally {
    dispose()
  }
})

it.each(["card", "widget"] as const)("switches only the current %s and distinguishes profiles of one browser", async (kind) => {
  vi.useFakeTimers()
  const root = document.createElement("div")
  document.body.append(root)
  const dispose = render(() => kind === "card" ? <CardPermissions target={card} feed={feed} /> : <WidgetSettings widget={widget} />, root)
  try {
    await settle()
    const details = root.querySelector("details")!
    const summary = details.querySelector("summary")!
    expect(details.open).toBe(false)
    expect(summary.textContent).toContain("networkTargets")
    expect(summary.querySelector("button")).toBeNull()
    summary.click()
    await settle()
    expect(details.open).toBe(true)
    const trigger = details.querySelector<HTMLButtonElement>("dt [aria-label=browserExtension]")!
    expect(trigger.closest("dt")?.textContent).toContain("networkTargets")
    expect(trigger.textContent).toContain(kind === "card" ? "followDefaultBrowser · Chrome · personal" : "removed- · browserOffline")
    const pointer = { bubbles: true, cancelable: true, pointerId: 1, pointerType: "mouse", button: 0 }
    trigger.dispatchEvent(new PointerEvent("pointerdown", pointer))
    await settle()
    const options = Array.from(document.querySelectorAll<HTMLElement>("[data-slot=select-item]"))
    expect(options.some(item => item.textContent === "Opera GX")).toBe(true)
    const option = options.find(item => item.textContent?.includes(kind === "card" ? "Chrome · My job" : "followDefaultBrowser"))!
    expect(option).toBeDefined()
    option.dispatchEvent(new PointerEvent("pointerdown", pointer))
    option.dispatchEvent(new PointerEvent("pointerup", pointer))
    option.click()
    await settle()
    expect(details.open).toBe(true)
    expect(mocks[kind]).toHaveBeenCalledWith(kind === "card"
      ? { cardId: "card", patch: {}, browserConnectionId: "work" }
      : { liveWidgetId: "widget", patch: {}, browserConnectionId: null })
  } finally {
    dispose()
    root.remove()
    await vi.advanceTimersByTimeAsync(250)
    vi.useRealTimers()
  }
})
