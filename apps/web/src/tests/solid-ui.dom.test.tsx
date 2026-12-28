/** @jest-environment happy-dom */
import type { Locale } from "@/lib/i18n"
import { Checkbox } from "@newsnext/ui/components/checkbox"
import { CommandEmpty, CommandInput, CommandItem, CommandList, Command as CommandRoot } from "@newsnext/ui/components/command"
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@newsnext/ui/components/dialog"
import { FlipAnimate } from "@newsnext/ui/components/flip-animate"
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@newsnext/ui/components/hover-card"
import { Markdown } from "@newsnext/ui/components/markdown"
import { ProxiedImage } from "@newsnext/ui/components/proxied-image"
import { RadioGroup, RadioGroupItem } from "@newsnext/ui/components/radio-group"
import { Switch } from "@newsnext/ui/components/switch"
import { VirtualList } from "@newsnext/ui/components/virtual-list"
import { ImageProxyContext, ImageRequestContext } from "@newsnext/ui/hooks/use-proxied-image"
import { render } from "@solidjs/web"
import { getHotkeyManager } from "@tanstack/hotkeys"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createMemo, createSignal, createStore, Errored, flush, For, onSettled, resolve } from "solid-js"
import { afterAll, afterEach, describe, expect, it, vi, onTestFinished } from "bun:test"
import { CardHeader } from "@/components/card-shell/card-header"
import { FeedIcon } from "@/components/card-shell/feed-icon"
import { ParamField } from "@/components/card-shell/settings/param-field"
import { ParameterSettings } from "@/components/card-shell/settings/parameter-settings"
import { FeedImageProvider } from "@/components/feed-image-provider"
import { CardBackFooter } from "@/components/card-shell/card-back-footer"
import { LiveCardEditForm } from "@/components/live-card/card-back/edit-form"
import { FeedErrorState } from "@/components/live-card/card-feed-state"
import { LiveCardItems } from "@/components/live-card/card-items"
import { FeedMarkScaleProvider } from "@/components/live-card/feed-mark-scale"
import { CardPermissions } from "@/components/card-shell/settings/permissions"
import { CardIdentityContext } from "@/components/card-shell/card-identity"
import { NewsItemAnnotation } from "@/components/live-card/news-item-annotation"
import { NewsItemLink } from "@/components/live-card/news-item-row"
import { ItemPreviewDialog } from "@/components/preview/item-preview"
import { ItemPreviewProvider } from "@/components/preview/item-preview-provider"
import { useHotkey, useHotkeys } from "@/hooks/use-hotkeys"
import { useI18n } from "@/hooks/use-i18n"
import { displayQuery } from "@/lib/display-query"
import { getCardRows } from "@/lib/feed/item-layout"
import { getSemanticImageScale } from "@/lib/feed/normalize-semantic-image"
import { i18next, I18nRuntimeContext } from "@/lib/i18n"
import { ItemReadState } from "@/lib/read-items"
import { ItemReadStateContext } from "@/store/read-items"

vi.mock("@/lib/feed/normalize-semantic-image", () => ({ getSemanticImageScale: vi.fn(async () => 1.25) }))
const disposers: Array<() => void> = []
afterEach(() => {
  disposers.splice(0).forEach(dispose => dispose())
  document.body.replaceChildren()
})
afterAll(async () => {
  // Pending popup focus work can run on the next frame after disposal.
  await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
})
function proxyImage(browserDependent = true) {
  return { blob: new Blob(["image"], { type: "image/png" }), browserDependent }
}
async function settle() {
  flush()
  await resolve(() => undefined)
  flush()
  await Promise.resolve()
}
function mount(view: () => ReturnType<typeof Context>) {
  const root = document.createElement("div")
  document.body.append(root)
  disposers.push(render(view, root))
  return root
}
function Context(props: {
  children?: import("@solidjs/web").JSX.Element
}) {
  const readItems = new ItemReadState({
    read: async () => [],
    mark: async () => {},
    reportError: console.error,
  })
  return (
    <ItemReadStateContext value={readItems}>
      <I18nRuntimeContext value={{ locale: "en", preference: "en" }}>
        <ItemPreviewProvider>{props.children}</ItemPreviewProvider>
      </I18nRuntimeContext>
    </ItemReadStateContext>
  )
}
describe("solid presentation contracts", () => {
  it("opens the global item modal from hover and restores the source link on Escape", async () => {
    const root = mount(() => (
      <Context>
        <CardIdentityContext value={{ title: ["Feed"], color: "blue" }}>
          <NewsItemLink row={getCardRows([{ position: 1, value: { title: ["Article"], url: "https://example.com/article", content: { text: "Full article body" } } }])[0]!}>Article</NewsItemLink>
        </CardIdentityContext>
      </Context>
    ))
    await settle()
    const link = root.querySelector<HTMLAnchorElement>("[data-news-item]")!
    root.querySelector("[data-preview-trigger]")!.dispatchEvent(new PointerEvent("pointerenter", { pointerType: "mouse" }))
    await vi.waitFor(() => expect(document.querySelector("[data-slot=hover-card-content][data-open] button")).not.toBeNull())
    document.querySelector<HTMLButtonElement>("[data-slot=hover-card-content][data-open] button")!.click()
    await settle()
    const modal = document.querySelector("[data-slot=dialog-content][data-open]")!
    expect(modal.textContent).toContain("Full article body")
    expect(modal.classList.contains("blue")).toBe(true)
    document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))
    document.activeElement?.dispatchEvent(new KeyboardEvent("keyup", { key: "Escape", bubbles: true, cancelable: true }))
    await settle()
    await vi.waitFor(() => expect(document.querySelector("[data-slot=dialog-content][data-open]")).toBeNull())
    expect(document.activeElement).toBe(link)
  })

  it("switches and closes the preview while ranking history requests are settling", async () => {
    const items = getCardRows(["first", "second", "third"].map((id, index) => ({ position: 2 * index + 1, value: { id, url: "https://example.com/article", title: [id] } })))
    const requests = new Map<string, { respond: (position: number) => void, signal: AbortSignal | null | undefined }>()
    const fetchRanking = (...[, init]: Parameters<typeof fetch>) => {
      const { method, params } = JSON.parse(String(init?.body))
      expect(method).toBe("app.ranking")
      const response = Promise.withResolvers<Response>()
      requests.set(params.id, {
        respond: position => response.resolve(Response.json({ result: [{ observedAt: Date.now() - 1000, position }] })),
        signal: init?.signal,
      })
      return response.promise
    }
    vi.stubGlobal("fetch", fetchRanking)
    onTestFinished(() => vi.unstubAllGlobals())
    const rankingHistory = { cardId: "card", feedVersion: 1, params: {} }
    const root = mount(() => (
      <Context>
        <CardIdentityContext value={{ title: ["Feed"], color: "blue" }}>
          <For each={items}>{item => <NewsItemLink row={item} rankingHistory={rankingHistory}>{item.value.title}</NewsItemLink>}</For>
        </CardIdentityContext>
      </Context>
    ))
    await settle()
    const triggers = root.querySelectorAll("[data-preview-trigger]")
    const pointer = (index: number, event: string) => triggers[index]!.dispatchEvent(new PointerEvent(event, { pointerType: "mouse" }))
    const content = () => document.querySelector("[data-slot=hover-card-content][data-open]")
    const chart = () => content()?.querySelector("[aria-label='Ranking history'] nn-line-chart")?.shadowRoot?.querySelector("svg")
    pointer(0, "pointerenter")
    await vi.waitFor(() => expect(requests.has("first")).toBe(true))
    requests.get("first")!.respond(9)
    await vi.waitFor(() => expect(chart()?.getAttribute("aria-label")).toContain("#9"))
    chart()!.dispatchEvent(new PointerEvent("pointermove", { clientX: 150, bubbles: true }))
    await vi.waitFor(() => expect(chart()?.querySelector("g")).toBeTruthy())
    pointer(0, "pointerleave")
    pointer(1, "pointerenter")
    await settle()
    expect(content()?.textContent).toBe("second")
    expect(content()?.querySelector("nn-line-chart")).toBeNull()
    pointer(1, "pointerleave")
    pointer(2, "pointerenter")
    await settle()
    expect(requests.get("second")?.signal?.aborted).toBe(true)
    requests.get("second")!.respond(8)
    requests.get("third")!.respond(7)
    await vi.waitFor(() => expect(chart()?.getAttribute("aria-label")).toContain("#7"))
    expect(chart()?.getAttribute("aria-label")).toContain("to #5 now")
    expect(content()?.textContent).toContain("third")
    pointer(2, "pointerleave")
    pointer(1, "pointerenter")
    await settle()
    const pending = requests.get("second")!
    expect(pending.signal?.aborted).toBe(false)
    expect(content()?.textContent).toBe("second")
    pointer(1, "pointerleave")
    await vi.waitFor(() => expect(content()).toBeNull())
    expect(pending.signal?.aborted).toBe(true)
    pending.respond(6)
    await settle()
    expect(content()).toBeNull()
  })

  it("updates the recovery icon identity when the card title changes", async () => {
    const [title, setTitle] = createSignal("First collection")
    const root = mount(() => (
      <Context>
        <CardIdentityContext value={{ get title() {
          return [title()]
        }, color: "blue" }}
        >
          <FeedErrorState onRefresh={() => {}} />
        </CardIdentityContext>
      </Context>
    ))
    await settle()
    expect(root.querySelector("svg[aria-label]")?.getAttribute("aria-label")).toContain("First collection")
    setTitle("Second collection")
    await settle()
    expect(root.querySelector("svg[aria-label]")?.getAttribute("aria-label")).toContain("Second collection")
  })
  it("uses the current preview navigation callback after the previous button becomes enabled", async () => {
    const [index, setIndex] = createSignal(0)
    const items = [{ url: "https://example.com/first", title: ["First"], mark: { src: "https://example.com/mark.png" } }, { url: "https://example.com/second", title: ["Second"], content: { markdown: "**Second body**" } }]
    mount(() => (
      <Context>
        <CardIdentityContext value={{ title: ["Feed"], color: "red" }}>
          <FeedMarkScaleProvider items={items.map((value, index) => ({ value, position: index + 1 }))} feedKey="feed">
            <ItemPreviewDialog open item={items[index()]!} index={0} onIndexChange={() => {}} onClose={() => {}} onPreviousItem={index() > 0 ? () => setIndex(value => value - 1) : undefined} onNextItem={index() < 1 ? () => setIndex(value => value + 1) : undefined} />
          </FeedMarkScaleProvider>
        </CardIdentityContext>
      </Context>
    ))
    await settle()
    const mark = document.querySelector<HTMLImageElement>("[role=dialog] footer img")!
    await vi.waitFor(() => expect(mark.style.transform).toBe("scale(1.25)"))
    const previous = document.querySelector<HTMLButtonElement>("button[aria-keyshortcuts=ArrowUp]")!
    const next = document.querySelector<HTMLButtonElement>("button[aria-keyshortcuts=ArrowDown]")!
    expect(previous.disabled).toBe(true)
    next.click()
    await settle()
    expect(index()).toBe(1)
    await vi.waitFor(() => expect(document.querySelector("[role=dialog] article strong")?.textContent).toBe("Second body"))
    expect(previous.disabled).toBe(false)
    expect(next.disabled).toBe(true)
    previous.click()
    await settle()
    expect(index()).toBe(0)
    expect(previous.disabled).toBe(true)
  })
  it.each(["single", "multiple"])("waits for a target and unregisters disabled %s shortcuts", async (kind) => {
    const register = vi.spyOn(getHotkeyManager(), "register")
    const [target, setTarget] = createSignal<HTMLElement | null>(null)
    const [hotkey, setHotkey] = createSignal<"F8" | null>("F8")
    const root = mount(() => {
      const options = { get target() {
        return target()
      } }
      if (kind === "single") {
        useHotkey(hotkey, () => {}, options)
      } else {
        useHotkeys(() => {
          const chord = hotkey()
          return chord ? [{ hotkey: chord, callback: () => {} }] : []
        }, options)
      }
      return <div />
    })
    await settle()
    expect(register).not.toHaveBeenCalled()
    setTarget(root.firstElementChild as HTMLElement)
    await settle()
    expect(register).toHaveBeenCalledOnce()
    expect(register.mock.calls[0]![2]?.target).toBe<Element | null>(root.firstElementChild)
    const registration = register.mock.results[0]!
    if (registration.type !== "return") throw new Error("Hotkey registration did not return a handle")
    const unregister = vi.spyOn(registration.value, "unregister")
    setHotkey(null)
    await settle()
    expect(unregister).toHaveBeenCalledOnce()
    unregister.mockRestore()
    register.mockRestore()
  })
  it("reveals ranking history when its asynchronous result arrives after the preview opens", async () => {
    const [history, setHistory] = createSignal<import("@/lib/feed/ranking-history").RankingHistoryData>()
    mount(() => (
      <Context>
        <CardIdentityContext value={{ title: ["Feed"], color: "red" }}>
          <ItemPreviewDialog open item={{ url: "https://example.com/ranked", title: ["Ranked"] }} position={2} rankingHistory={history()} index={0} onIndexChange={() => {}} onClose={() => {}} />
        </CardIdentityContext>
      </Context>
    ))
    await settle()
    const article = document.querySelector("[role=dialog] article")!
    const chart = () => article.querySelector("nn-line-chart")?.shadowRoot?.querySelector("svg")
    expect(article.querySelector("nn-line-chart")).toBeNull()
    const now = Date.now()
    setHistory({ queriedAt: now, positions: [{ observedAt: now - 1000, position: 4 }] })
    await settle()
    await vi.waitFor(() => expect(chart()?.getAttribute("aria-label")).toContain("#4"))
    expect(chart()?.querySelector("path")?.getAttribute("d")).toBe("M32,80H272V10")
    expect(chart()?.textContent).toContain("Now")
    setHistory(undefined)
    await settle()
    expect(article.querySelector("nn-line-chart")).toBeNull()
  })
  it("opens hover previews without remounting the page or losing the hovered link", async () => {
    const [open, setOpen] = createSignal(false)
    let mounts = 0
    function Page() {
      mounts++
      return (
        <main>
          <input aria-label="Unrelated draft" />
          <HoverCard open={open()} onOpenChange={setOpen}>
            <HoverCardTrigger href="#news">News item</HoverCardTrigger>
            <HoverCardContent>News preview</HoverCardContent>
          </HoverCard>
        </main>
      )
    }
    const root = mount(() => <Errored fallback={error => <p role="alert">{String(error())}</p>}><Page /></Errored>)
    await settle()
    const link = root.querySelector("a")!
    const input = root.querySelector<HTMLInputElement>("input")!
    input.value = "Draft"
    setOpen(true)
    await settle()
    expect(root.querySelector("[role=alert]")?.textContent).toBeUndefined()
    expect(document.querySelector("[data-slot=hover-card-content]")?.textContent).toBe("News preview")
    setOpen(false)
    await settle()
    expect(mounts).toBe(1)
    expect(root.querySelector("a")).toBe(link)
    expect(root.querySelector("input")).toBe(input)
    expect(input.value).toBe("Draft")
  })
  it("retains a draft when a dialog requests persistent content", async () => {
    const [open, setOpen] = createSignal(true)
    mount(() => (
      <Dialog open={open()} onOpenChange={setOpen}>
        <DialogContent keepMounted>
          <DialogTitle>Details</DialogTitle>
          <input aria-label="Draft" />
        </DialogContent>
      </Dialog>
    ))
    await settle()
    const input = document.querySelector<HTMLInputElement>("input[aria-label=\"Draft\"]")!
    input.value = "Unfinished edit"
    setOpen(false)
    await settle()
    expect(document.querySelector("[role=dialog]")?.hasAttribute("data-open")).toBe(false)
    setOpen(true)
    await settle()
    expect(document.querySelector("input[aria-label=\"Draft\"]")).toBe(input)
    expect(input.value).toBe("Unfinished edit")
  })
  it("summarizes permission groups and distinguishes routes without exposing secret keys", async () => {
    const root = mount(() => (
      <Context>
        <CardPermissions feed={{
          id: "test:latest",
          version: 1,
          metadata: {},
          source: { title: "Test", category: "social", color: "blue" },
          network: [
            { host: "example.com", transport: "extension.fetch", context: "https://example.com/", credentials: "include", path: "/page" },
            { host: "example.com", transport: "extension.fetch", pathPrefix: "/api/" },
          ],
          imageProxy: [{ host: "*.example.com" }],
          secrets: [
            { type: "cookie", key: "secretKey", itemKey: "cookieName", origin: "https://example.com" },
            { type: "localStorage", key: "storageKey", itemKey: "privateItem", origin: "https://account.example.com" },
          ],
        }}
        />
      </Context>
    ))
    await settle()
    expect(root.querySelector("details")?.open).toBe(false)
    expect(root.querySelector("summary")?.textContent).toContain("Network · Image proxy · Cookies · Local storage")
    expect(Array.from(root.querySelectorAll("li"), row => row.textContent)).toEqual([
      "https://example.com/pageBrowser tab",
      "https://example.comPath prefix /api/Extension",
      "https://*.example.comDirect",
      "https://example.com",
      "https://account.example.com",
    ])
  })
  it("keeps empty fields editable and avoids a disclosure for empty permissions", async () => {
    const root = mount(() => (
      <Context>
        <LiveCardEditForm
          target={{ kind: "card", id: "saved", boardId: "board" }}
          definitionReady
          feed={{
            id: "saved",
            boardId: "board",
            feedId: "test:latest",
            version: 1,
            source: { title: "Test", category: "social", color: "blue" },
            metadata: { title: ["Latest"] },
            feedMetadata: {},
            network: [],
            params: { limit: { type: "number", title: "Limit", default: 5 } },
          }}
        />
      </Context>
    ))
    await settle()
    const sections = root.querySelectorAll("section")
    expect(sections[0]?.textContent).toContain("Limit")
    expect(sections[1]?.textContent).toContain("Latest")
    expect(root.querySelector("details")).toBeNull()
    expect(root.textContent).toContain("No additional permissions")
    expect(root.textContent).not.toContain("Description")
    root.querySelector<HTMLButtonElement>("button[title=\"Edit metadata\"]")!.click()
    await settle()
    expect(root.querySelectorAll("input")).toHaveLength(4)
    expect(root.querySelector<HTMLInputElement>("input[aria-label=\"Title\"]")?.value).toBe("Latest")
    Array.from(root.querySelectorAll("button")).find(button => button.textContent === "Cancel")!.click()
    await settle()
    expect(root.textContent).not.toContain("Description")
  })
  it("copies the complete saved card ID and confirms the copy", async () => {
    const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined)
    onTestFinished(() => write.mockRestore())
    const id = "github:trending::axDypYW04tyMOrlo"
    const root = mount(() => (
      <Context>
        <CardHeader sourceTitle="GitHub" title="Trending" heading={<span>Work</span>} actions={null} />
        <footer><CardBackFooter active definitionId="github:trending" target={{ kind: "card", boardId: "board", id: "axDypYW04tyMOrlo" }} /></footer>
      </Context>
    ))
    await settle()
    expect(root.querySelector("footer code")?.textContent).toBe(id)
    expect(root.querySelector("footer button")?.getAttribute("title")).toBe(id)
    expect(root.querySelector("[data-card-header]")?.textContent).toBe("Work")
    expect(root.textContent).not.toContain("Card ID")
    expect(root.textContent).not.toContain("GitHub")
    expect(root.textContent).not.toContain("Trending")
    root.querySelector<HTMLElement>("code")!.click()
    await settle()
    expect(write).toHaveBeenCalledWith(id)
    expect(root.querySelector("[role=status]")?.textContent).toBe("Copied")
  })
  it("shows a source label after a distinct feed title", async () => {
    const [title, setTitle] = createSignal<string | undefined>("Trending")
    const root = mount(() => (
      <Context>
        <CardHeader sourceTitle="GitHub" title={title()} icon="https://example.com/icon.png" actions={null} />
      </Context>
    ))
    await settle()
    const header = root.querySelector("[data-card-header]")!
    expect(header.textContent).toBe("TrendingGitHub")
    setTitle("GitHub")
    await settle()
    expect(header.textContent).toBe("GitHub")
    setTitle(undefined)
    await settle()
    expect(header.textContent).toBe("GitHub")
  })
  it("prioritizes mounted card headers while list icons stay lazy", async () => {
    const icon = "https://example.com/icon.png"
    const root = mount(() => (
      <Context>
        <CardHeader sourceTitle="Card" icon={icon} actions={null} />
        <FeedIcon title="List" icon={icon} />
      </Context>
    ))
    await settle()
    const [header, list] = root.querySelectorAll("img")
    expect(header?.loading).toBe("eager")
    expect(header?.getAttribute("fetchpriority")).toBe("high")
    expect(list?.loading).toBe("lazy")
    expect(list?.hasAttribute("fetchpriority")).toBe(false)
  })
  it("keeps loaded images visible when their parent changes without changing the URL", async () => {
    const [model, setModel] = createSignal({ src: "https://example.com/icon.png", title: "First" })
    const root = mount(() => <ProxiedImage src={model().src} alt={model().title} loading="eager" />)
    await settle()
    const image = root.querySelector("img")!
    image.dispatchEvent(new Event("load"))
    await settle()
    setModel({ src: "https://example.com/icon.png", title: "Updated" })
    await settle()
    expect(root.querySelector("img")).toBe(image)
    expect(image.style.visibility).toBe("")
    expect(image.alt).toBe("Updated")
    expect(image.loading).toBe("eager")
  })
  it("reveals a cached image without waiting for another load event", async () => {
    const complete = vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true)
    const naturalWidth = vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(64)
    try {
      const [src, setSrc] = createSignal("https://example.com/cached.png")
      const onLoad = vi.fn()
      const ref = vi.fn()
      const root = mount(() => <ProxiedImage ref={ref} src={src()} alt="Picture" onLoad={onLoad} />)
      await settle()
      const image = root.querySelector("img")!
      expect(ref).toHaveBeenCalledWith(image)
      expect(image.style.visibility).toBe("")
      expect(image.alt).toBe("Picture")
      expect(onLoad).not.toHaveBeenCalled()
      complete.mockReturnValue(false)
      naturalWidth.mockReturnValue(0)
      setSrc("https://example.com/pending.png")
      await settle()
      expect(image.style.visibility).toBe("hidden")
      complete.mockReturnValue(true)
      image.dispatchEvent(new Event("error"))
      await settle()
      expect(image.style.visibility).toBe("hidden")
    } finally {
      complete.mockRestore()
      naturalWidth.mockRestore()
    }
  })
  it("switches the shared item list between timeline, ranking and plain rows", async () => {
    const [type, setType] = createSignal<"ranking" | "list" | "timeline" | undefined>("timeline")
    const items = [
      { position: 1, value: { url: "https://example.com/entry", title: ["Entry"], publishedAt: Date.now() - 60000 } },
      { position: 2, value: { url: "https://example.com/undated", title: ["Undated"] } },
    ]
    const scroller = document.createElement("div")
    document.body.append(scroller)
    Object.defineProperties(scroller, { clientWidth: { value: 400 }, clientHeight: { value: 180 } })
    const root = mount(() => (
      <Context>
        <CardIdentityContext value={{ title: ["Feed"], color: "blue" }}>
          <LiveCardItems items={items} kind={type()} scrollElement={scroller} />
        </CardIdentityContext>
      </Context>
    ))
    const rail = () => root.querySelector("svg path[stroke='var(--timeline-rail-color)']")
    await vi.waitFor(() => expect(rail()).not.toBeNull())
    expect(root.querySelectorAll("[data-news-item]")[1]?.textContent).toBe("Undated")
    setType("ranking")
    await settle()
    expect(rail()).toBeNull()
    expect(root.querySelector("[data-news-item]")?.textContent).toContain("1Entry")
    setType("list")
    await settle()
    expect(rail()).toBeNull()
    expect(root.querySelector("[data-news-item]")?.textContent).toStartWith("Entry")
    setType(undefined)
    await settle()
    expect(rail()).toBeNull()
    setType("timeline")
    await settle()
    expect(rail()).not.toBeNull()
  })
  it("retains loaded item images when fresh Feed records reuse their URLs", async () => {
    const record = (id: string, likes: number) => ({ url: `https://example.com/${id}`, title: [id], info: { author: { name: id, icon: `https://example.com/${id}.png` } }, mark: { src: "https://example.com/mark.png" }, stats: { likes } })
    const [records, setItems] = createSignal([record("alice", 1), record("bob", 2)])
    const items = createMemo(() => records().map((value, index) => ({ value, position: index + 1 })))
    const proxy = vi.fn(async () => proxyImage())
    const scroller = document.createElement("div")
    document.body.append(scroller)
    Object.defineProperties(scroller, { clientWidth: { value: 400 }, clientHeight: { value: 180 } })
    const root = mount(() => (
      <Context>
        <ImageProxyContext value={proxy}>
          <CardIdentityContext value={{ title: ["Feed"], color: "blue" }}>
            <FeedMarkScaleProvider items={items()} feedKey="feed">
              <LiveCardItems items={items()} scrollElement={scroller} kind="list" />
            </FeedMarkScaleProvider>
          </CardIdentityContext>
        </ImageProxyContext>
      </Context>
    ))
    await settle()
    const rows = [...root.querySelectorAll<HTMLAnchorElement>("[data-news-item]")]
    expect(rows).toHaveLength(2)
    const imagesByRow = new Map(rows.map(row => [row.href, [...row.querySelectorAll("img")]]))
    const avatar = imagesByRow.get(rows[0]!.href)![0]!
    expect(avatar.loading).toBe("eager")
    expect(avatar.getAttribute("fetchpriority")).toBe("high")
    expect(imagesByRow.get(rows[0]!.href)![1]!.getAttribute("fetchpriority")).toBe("low")
    avatar.dispatchEvent(new Event("error"))
    await vi.waitFor(() => expect(avatar.src.startsWith("blob:")).toBe(true))
    root.querySelectorAll("img").forEach(image => image.dispatchEvent(new Event("load")))
    await settle()
    const proxySrc = avatar.src
    const proxyCalls = proxy.mock.calls.length
    expect(proxyCalls).toBe(1)
    setItems([record("bob", 3), record("alice", 4)])
    await settle()
    root.querySelectorAll<HTMLAnchorElement>("[data-news-item]").forEach((row) => {
      const images = [...row.querySelectorAll("img")]
      expect(images).toHaveLength(2)
      images.forEach((image, index) => {
        expect(image).toBe(imagesByRow.get(row.href)![index]!)
        expect(image.style.visibility).toBe("")
      })
    })
    expect(avatar.src).toBe(proxySrc)
    expect(proxy).toHaveBeenCalledTimes(proxyCalls)
  })
  it("dismisses primitive dialogs with Escape and restores trigger focus", async () => {
    function Example() {
      const [open, setOpen] = createSignal(false)
      return (
        <Dialog open={open()} onOpenChange={setOpen}>
          <DialogTrigger>Open</DialogTrigger>
          <DialogContent>
            <DialogTitle>Settings</DialogTitle>
            <DialogDescription>Preferences</DialogDescription>
            <input aria-label="Setting" />
          </DialogContent>
        </Dialog>
      )
    }
    const root = mount(() => <Example />)
    await settle()
    const trigger = root.querySelector<HTMLButtonElement>("button")!
    trigger.focus()
    trigger.click()
    await settle()
    await vi.waitFor(() => expect(document.querySelector("[role=\"dialog\"][data-open]")).not.toBeNull())
    document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))
    document.activeElement?.dispatchEvent(new KeyboardEvent("keyup", { key: "Escape", bubbles: true, cancelable: true }))
    await settle()
    await vi.waitFor(() => expect(document.querySelector("[role=\"dialog\"][data-open]")).toBeNull())
    expect(document.activeElement).toBe(trigger)
  })
  it("mounts dependent panel queries after an asynchronous catalog resolves", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const catalogGate = Promise.withResolvers<Array<{ id: string }>>()
    function Panel(props: { id: string }) {
      const params = createMemo(() => ({ id: props.id }))
      const query = displayQuery(() => ({ queryKey: ["catalog-panel", params()], queryFn: async () => props.id }))
      return <output>{query.data ?? "Loading panel"}</output>
    }
    function Catalog() {
      const catalog = displayQuery(() => ({ queryKey: ["catalog"], queryFn: () => catalogGate.promise }))
      return <For each={catalog.data ?? []} keyed={item => item.id}>{item => <Panel id={item().id} />}</For>
    }
    const root = mount(() => <QueryClientProvider client={client}><Catalog /></QueryClientProvider>)
    await settle()
    catalogGate.resolve([{ id: "gold" }])
    await vi.waitFor(() => expect(root.textContent).toBe("gold"))
  })
  it("retains cached panel content while a refresh fails", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    client.setQueryData(["retained-panel"], { text: "Saved content" })
    const gate = Promise.withResolvers<{ text: string }>()
    const fetch = vi.fn(() => gate.promise)
    function Panel() {
      const query = displayQuery(() => ({ queryKey: ["retained-panel"], queryFn: fetch, staleTime: Infinity }))
      return (
        <output>
          {query.data?.text}
          {" "}
          {query.isError ? "Offline" : query.isFetching ? "Refreshing" : ""}
        </output>
      )
    }
    const root = mount(() => <QueryClientProvider client={client}><Panel /></QueryClientProvider>)
    await settle()
    expect(root.textContent).toBe("Saved content ")
    const refresh = client.invalidateQueries({ queryKey: ["retained-panel"] })
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce())
    await vi.waitFor(() => expect(root.textContent).toBe("Saved content Refreshing"))
    gate.reject(new Error("Offline"))
    await refresh
    await vi.waitFor(() => expect(root.textContent).toBe("Saved content Offline"))
  })
  it("keeps disabled queries from holding panel readiness and retains local loading/error UI", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const [state, setState] = createStore({ enabled: false })
    const gate = Promise.withResolvers<{
      text: string
    }>()
    let ready = false
    function Panel() {
      const snapshotQuery = displayQuery(() => ({ queryKey: ["display-snapshot"], enabled: state.enabled, queryFn: () => gate.promise }))
      const query = displayQuery(() => ({ queryKey: ["display"], enabled: state.enabled && snapshotQuery.isFetched, queryFn: async () => ({ text: "Fresh" }) }))
      onSettled(() => {
        ready = true
      })
      return <output>{query.data?.text ?? snapshotQuery.data?.text ?? "Loading"}</output>
    }
    const root = mount(() => <QueryClientProvider client={client}><Panel /></QueryClientProvider>)
    await settle()
    expect(ready).toBe(true)
    expect(root.textContent).toBe("Loading")
    setState((d) => {
      d.enabled = true
    })
    await settle()
    expect(root.textContent).toBe("Loading")
    gate.resolve({ text: "Ready" })
    await vi.waitFor(() => expect(root.textContent).toBe("Fresh"))
    const errorClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    function Failure() {
      const query = displayQuery(() => ({ queryKey: ["error"], queryFn: async () => {
        throw new Error("Offline")
      } }))
      return <output>{query.isError ? "Offline" : query.data ?? "Loading"}</output>
    }
    const failed = mount(() => <QueryClientProvider client={errorClient}><Failure /></QueryClientProvider>)
    await settle()
    await vi.waitFor(() => expect(failed.textContent).toBe("Offline"))
  })
  it("previews a card description on its avatar and keeps the homepage action", async () => {
    const [desc, setDesc] = createSignal("   ")
    const root = mount(() => (
      <Context><CardHeader title="Alice" sourceTitle="Example" desc={desc()} home="https://example.com/alice" actions={null} /></Context>
    ))
    await settle()
    const header = root.querySelector<HTMLElement>("[data-card-header]")!
    const height = vi.spyOn(document.documentElement, "clientHeight", "get").mockReturnValue(768)
    onTestFinished(() => height.mockRestore())
    header.getBoundingClientRect = () => new DOMRect(40, 20, 336, 32)
    const avatar = () => header.querySelector<HTMLButtonElement>("button")!
    const preview = () => document.querySelector<HTMLElement>("[data-slot=hover-card-content][data-open]")
    expect(avatar().title).toBe("Example")
    expect(avatar().hasAttribute("data-card-drag-excluded")).toBe(true)
    setDesc("  About Alice  ")
    await settle()
    expect(avatar().title).toBe("")
    avatar().dispatchEvent(new PointerEvent("pointerenter", { pointerType: "mouse" }))
    await vi.waitFor(() => expect(preview()?.textContent).toContain("About Alice"))
    expect(preview()?.textContent).toContain("Alice · Example")
    const style = preview()!.style
    expect(style.left).toBe("40px")
    expect(style.top).toBe("60px")
    expect(style.getPropertyValue("--anchor-width")).toBe("336px")
    const open = vi.spyOn(window, "open").mockReturnValue(null)
    onTestFinished(() => open.mockRestore())
    avatar().click()
    expect(open).toHaveBeenCalledWith("https://example.com/alice", "_blank")
    setDesc("")
    await vi.waitFor(() => expect(preview()).toBeNull())
    avatar().click()
    expect(open).toHaveBeenCalledTimes(2)
  })
  it("transfers a shared drag handle between flipped headers and clears it when disabled", async () => {
    const [state, setState] = createStore({ flipped: false, enabled: true })
    let handle: HTMLDivElement | null = null
    const bind = (element: HTMLDivElement | null) => {
      handle = element
    }
    const root = mount(() => (
      <Context>
        <section data-face="front"><CardHeader sourceTitle="Card" actions={null} dragHandleRef={state.enabled && !state.flipped ? bind : undefined} /></section>
        <section data-face="back"><CardHeader sourceTitle="Card" actions={null} dragHandleRef={state.enabled && state.flipped ? bind : undefined} /></section>
      </Context>
    ))
    await settle()
    expect(handle).toBe<Element | null>(root.querySelector("[data-face=\"front\"] [data-card-header]"))
    setState((d) => {
      d.flipped = true
    })
    await settle()
    expect(handle).toBe<Element | null>(root.querySelector("[data-face=\"back\"] [data-card-header]"))
    setState((d) => {
      d.flipped = false
    })
    await settle()
    expect(handle).toBe<Element | null>(root.querySelector("[data-face=\"front\"] [data-card-header]"))
    setState((d) => {
      d.enabled = false
    })
    await settle()
    expect(handle).toBeNull()
  })
  it("filters and navigates commands with a signal setter callback", async () => {
    function Commands() {
      const [value, setValue] = createSignal<string | null>()
      const [active, setActive] = createSignal(false)
      return (
        <CommandRoot highlightOnHover={false} onValueChange={setValue}>
          <CommandInput />
          <CommandList>
            <CommandEmpty class="min-h-32">No matching commands</CommandEmpty>
            <CommandItem value="Alpha" onHighlightChange={setActive}><span data-preview-active={active() ? "" : undefined}>Alpha</span></CommandItem>
            <CommandItem value="Beta">Beta</CommandItem>
            <CommandItem value="Disabled" disabled>Disabled</CommandItem>
          </CommandList>
          <output>{value()}</output>
        </CommandRoot>
      )
    }
    const root = mount(() => <Commands />)
    await settle()
    expect(root.querySelector("[role=option][data-highlighted]")?.textContent).toBe("Alpha")
    expect(root.querySelector("[data-preview-active]")?.textContent).toBe("Alpha")
    const status = root.querySelector("[data-slot=command-empty]")!
    expect(status.getAttribute("aria-live")).toBe("polite")
    expect(status.hasAttribute("data-empty")).toBe(false)
    expect(status.textContent).toBe("")
    const input = root.querySelector("input")!
    root.querySelector<HTMLElement>("[data-slot=input-group-addon]")!.click()
    expect(document.activeElement).toBe(input)
    input.value = "Beta"
    input.dispatchEvent(new Event("input", { bubbles: true }))
    await settle()
    expect(root.querySelector("output")?.textContent).toBe("Beta")
    expect(root.querySelector("[role=option][data-highlighted]")?.textContent).toBe("Beta")
    expect(root.querySelector("[data-preview-active]")).toBeNull()
    input.value = ""
    input.dispatchEvent(new Event("input", { bubbles: true }))
    await settle()
    expect(root.querySelector("[role=option][data-highlighted]")?.textContent).toBe("Alpha")
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }))
    await settle()
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }))
    await settle()
    expect(root.querySelector("output")?.textContent).toBe("Alpha")
    expect(root.querySelector("[role=option][data-disabled]")?.textContent).toBe("Disabled")
    const beta = [...root.querySelectorAll<HTMLElement>("[role=option]")].find(item => item.textContent === "Beta")!
    beta.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerType: "mouse" }))
    await settle()
    expect(root.querySelector("output")?.textContent).toBe("Alpha")
    beta.click()
    await settle()
    expect(root.querySelector("output")?.textContent).toBe("Beta")
    input.value = "no-match"
    input.dispatchEvent(new Event("input", { bubbles: true }))
    await settle()
    expect(status.hasAttribute("data-empty")).toBe(true)
    expect(status.textContent).toBe("No matching commands")
    input.value = ""
    input.dispatchEvent(new Event("input", { bubbles: true }))
    await settle()
    expect(status.hasAttribute("data-empty")).toBe(false)
    expect(status.textContent).toBe("")
  })
  it("updates language through a stable context", async () => {
    const [state, setState] = createStore<{
      locale: Locale
    }>({ locale: "en" })
    function Label() {
      const i18n = useI18n()
      return <span>{i18n.t("settings")}</span>
    }
    const context = { get locale() {
      return state.locale
    }, preference: "en" as const }
    const root = mount(() => <I18nRuntimeContext value={context}><Label /></I18nRuntimeContext>)
    await settle()
    expect(root.textContent).toBe(i18next.getFixedT("en")("settings"))
    setState((d) => {
      d.locale = "zh-CN"
    })
    await settle()
    expect(root.textContent).toBe(i18next.getFixedT("zh-CN")("settings"))
  })
  it("shows parameter help in both modes and hides empty descriptions", async () => {
    const [description, setDescription] = createSignal("Choose a language.")
    const [editing, setEditing] = createSignal(false)
    const root = mount(() => (
      <Context>
        <ParamField
          param={{ type: "text", title: "Language", description: description(), default: "en" }}
          value="en"
          editable={editing()}
          onChange={() => {}}
        />
      </Context>
    ))
    await settle()
    const help = () => root.querySelector("button[aria-label='Choose a language.']")
    const popup = () => document.querySelector("[data-slot=hover-card-content][data-open]")
    help()!.dispatchEvent(new PointerEvent("pointerenter", { pointerType: "mouse" }))
    await vi.waitFor(() => expect(popup()?.textContent).toContain("Choose a language."))
    setEditing(true)
    await settle()
    expect(help()).not.toBeNull()
    setDescription("  ")
    await vi.waitFor(() => expect(popup()).toBeNull())
    expect(help()).toBeNull()
  })
  it("opens editing reactively and selects primitive options", async () => {
    const [state, setState] = createStore({ editing: false, value: "a" })
    const root = mount(() => (
      <Context>
        <ParamField
          param={{ type: "select", title: "Mode", default: "a", values: [{ value: "a", label: "Alpha" }, { value: "b", label: "Beta" }] }}
          value={state.value}
          editable={state.editing}
          onChange={value => setState((d) => {
            d.value = String(value)
          })}
        />
      </Context>
    ))
    await settle()
    expect(root.querySelector("[role=\"combobox\"]")).toBeNull()
    setState((d) => {
      d.editing = true
    })
    await settle()
    const trigger = root.querySelector<HTMLButtonElement>("button[aria-label=\"Mode\"]")!
    expect(trigger).not.toBeNull()
    trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }))
    await settle()
    const beta = [...document.querySelectorAll<HTMLElement>("[role=\"option\"]")].find(option => option.textContent?.includes("Beta"))!
    expect(beta).toBeDefined()
    beta.click()
    await settle()
    expect(state.value).toBe("b")
    expect(trigger.textContent).toContain("Beta")
  })
  it("merges untouched fields and cancels edits against the latest saved parameters", async () => {
    const [state, setState] = createStore({ limit: 5, label: "first", selection: ["a"] })
    const schema = { limit: { type: "number" as const, title: "Limit", default: 10 }, label: { type: "text" as const, title: "Label", default: "" } }
    const root = mount(() => <Context><ParameterSettings params={schema} initialValues={state} onSave={vi.fn()} onReset={vi.fn()} /></Context>)
    const edit = () => root.querySelector<HTMLButtonElement>("button[title='Edit parameters']")!.click()
    const field = (label: string) => root.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!
    await settle()
    edit()
    await settle()
    const input = field("Limit")
    input.value = "17"
    input.dispatchEvent(new Event("input", { bubbles: true }))
    await settle()
    setState((d) => {
      d.selection.push("b")
    })
    await settle()
    expect(field("Limit")).toBe(input)
    expect(input.value).toBe("17")
    setState((d) => {
      d.limit = 8
      d.label = "second"
    })
    await settle()
    expect(field("Limit").value).toBe("17")
    expect(field("Label").value).toBe("second")
    const save = () => root.querySelector<HTMLButtonElement>("button[aria-label='Save']")!
    expect(save().disabled).toBe(false)
    Array.from(root.querySelectorAll("button")).find(button => button.textContent === "Cancel")!.click()
    await settle()
    edit()
    await settle()
    expect(field("Limit").value).toBe("8")
    expect(save().disabled).toBe(true)
  })
  it("keeps unfinished numbers and reset previews local until save", async () => {
    const onSave = vi.fn()
    const onReset = vi.fn()
    const schema = { count: { type: "number" as const, title: "Count", default: 10, min: 0, max: 100 } }
    const root = mount(() => <Context><ParameterSettings params={schema} initialValues={{ count: 20 }} onSave={onSave} onReset={onReset} /></Context>)
    await settle()
    const button = (label: string) => [...root.querySelectorAll("button")].find(node => node.textContent === label || node.getAttribute("aria-label") === label)!
    const enter = async (value: string) => {
      const input = root.querySelector("input")!
      input.value = value
      input.dispatchEvent(new Event("input", { bubbles: true }))
      await settle()
      expect(input.value).toBe(value)
    }
    button("Edit").click()
    await settle()
    expect(button("Save").disabled).toBe(true)
    await enter("")
    expect(button("Save").disabled).toBe(true)
    expect(root.querySelector("[role=alert]")?.textContent).toBe("Enter a number")
    await enter("105")
    expect(button("Save").disabled).toBe(true)
    expect(root.querySelector("[role=alert]")?.textContent).toBe("Maximum 100")
    await enter("20")
    expect(button("Save").disabled).toBe(true)
    await enter("5")
    expect(button("Save").disabled).toBe(false)
    button("Reset").click()
    await settle()
    expect(root.textContent).toContain("10")
    expect(onReset).not.toHaveBeenCalled()
    button("Undo reset").click()
    await settle()
    expect(root.querySelector("input")!.value).toBe("5")
    button("Save").click()
    await vi.waitFor(() => expect(onSave).toHaveBeenCalledExactlyOnceWith({ count: 5 }))
    await settle()
    button("Edit").click()
    await settle()
    button("Reset").click()
    await settle()
    button("Cancel").click()
    await settle()
    expect(root.textContent).toContain("5")
    expect(onReset).not.toHaveBeenCalled()
  })
  it("keeps parameter input nodes and focus while validation and draft values change", async () => {
    const schema = { limit: { type: "number" as const, title: "Limit", default: 5, min: 0 } }
    function Form() {
      return <ParameterSettings params={schema} initialValues={{ limit: 5 }} onSave={vi.fn()} onReset={vi.fn()} />
    }
    const root = mount(() => <Context><Form /></Context>)
    await settle()
    root.querySelector<HTMLButtonElement>("button[title=\"Edit parameters\"]")!.click()
    await settle()
    const input = root.querySelector<HTMLInputElement>("input[aria-label=\"Limit\"]")!
    input.focus()
    for (const value of [17, 28]) {
      input.value = String(value)
      input.dispatchEvent(new Event("input", { bubbles: true }))
      await settle()
      expect(root.querySelector("input[aria-label=\"Limit\"]")).toBe(input)
      expect(document.activeElement).toBe(input)
      expect(input.value).toBe(String(value))
    }
  })
  it("retains the card front when details first mount and the card flips", async () => {
    const [state, setState] = createStore({ visited: false, flipped: false })
    let fronts = 0
    function Front() {
      fronts++
      return <input value="unsaved" />
    }
    const root = mount(() => <FlipAnimate rotate="y" flipped={state.flipped} front={<Front />} back={state.visited && <div>Details</div>} />)
    await settle()
    const input = root.querySelector("input")!
    input.value = "draft"
    setState((d) => {
      d.visited = true
      d.flipped = true
    })
    await settle()
    setState((d) => {
      d.flipped = false
    })
    await settle()
    expect(root.querySelector(".flip-animate-face")?.getAttribute("data-turned")).toBe("false")
    expect(root.querySelector(".flip-animate-face[data-reverse]")?.getAttribute("data-turned")).toBe("true")
    expect(fronts).toBe(1)
    expect(root.querySelector("input")).toBe(input)
    expect(input.value).toBe("draft")
  })
  it("operates the full radio, switch and checkbox surfaces with accessible labels", async () => {
    const [state, setState] = createStore({ choice: "a", enabled: false, checked: false })
    const root = mount(() => (
      <form>
        <RadioGroup
          variant="segmented"
          name="choice"
          value={state.choice}
          onValueChange={value => setState((d) => {
            d.choice = String(value)
          })}
        >
          <RadioGroupItem value="a">Alpha</RadioGroupItem>
          <RadioGroupItem value="b">Beta</RadioGroupItem>
        </RadioGroup>
        <Switch
          aria-label="Enable"
          name="enabled"
          value="yes"
          checked={state.enabled}
          onCheckedChange={value => setState((d) => {
            d.enabled = value
          })}
        />
        <Checkbox
          aria-label="Accept"
          name="checked"
          value="yes"
          checked={state.checked}
          onCheckedChange={value => setState((d) => {
            d.checked = value === true
          })}
        />
      </form>
    ))
    await settle()
    const radio = [...root.querySelectorAll<HTMLElement>("[role=radio]")].find(item => item.textContent === "Beta")!
    const toggle = root.querySelector<HTMLElement>("[role=\"switch\"][aria-label=\"Enable\"]")!
    const checkbox = root.querySelector<HTMLElement>("[role=\"checkbox\"][aria-label=\"Accept\"]")!
    radio.click()
    toggle.querySelector<HTMLElement>("[data-slot=\"switch-control\"]")!.click()
    checkbox.querySelector<HTMLElement>("[data-slot=\"checkbox-control\"]")!.click()
    await settle()
    expect(state.choice).toBe("b")
    expect(state.enabled).toBe(true)
    expect(state.checked).toBe(true)
    for (const control of [radio, toggle, checkbox])
      expect(control.getAttribute("aria-checked")).toBe("true")
    expect(Object.fromEntries(new FormData(root.querySelector("form")!))).toEqual({
      choice: "b",
      enabled: "yes",
      checked: "yes",
    })
    radio.focus()
    radio.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true }))
    await settle()
    expect(state.choice).toBe("a")
  })
  it("loads the original first and falls back to the daemon proxy after an error", async () => {
    const [state, setState] = createStore({ src: "https://example.com/one.png" })
    const proxy = vi.fn(async () => proxyImage())
    const onError = vi.fn()
    const root = mount(() => <ImageProxyContext value={proxy}><ProxiedImage src={state.src} alt="Picture" onError={onError} /></ImageProxyContext>)
    await settle()
    const image = root.querySelector("img")!
    expect(image.src).toBe(state.src)
    expect(image.referrerPolicy).toBe("no-referrer")
    expect(proxy).not.toHaveBeenCalled()
    image.dispatchEvent(new Event("load"))
    await settle()
    expect(image.style.visibility).toBe("")
    setState((d) => {
      d.src = "//example.com/two.png"
    })
    flush()
    expect(image.style.visibility).toBe("hidden")
    expect(image.src).toBe("https://example.com/two.png")
    image.dispatchEvent(new Event("error"))
    flush()
    expect(image.hasAttribute("src")).toBe(false)
    await vi.waitFor(() => expect(image.src.startsWith("blob:")).toBe(true))
    expect(proxy).toHaveBeenCalledWith("https://example.com/two.png", expect.any(AbortSignal), undefined, undefined)
    expect(proxy).toHaveBeenCalledOnce()
    expect(onError).not.toHaveBeenCalled()
    image.dispatchEvent(new Event("load"))
    await settle()
    expect(image.style.visibility).toBe("")
  })
  it("reports a remote image error after the fallback fails", async () => {
    const response = Promise.withResolvers<ReturnType<typeof proxyImage>>()
    const proxy = vi.fn(() => response.promise)
    const onError = vi.fn()
    const root = mount(() => (
      <ImageProxyContext value={proxy}>
        <ProxiedImage src="https://example.com/unavailable.png" alt="Image" onError={onError} />
      </ImageProxyContext>
    ))
    await settle()
    const image = root.querySelector("img")!
    image.dispatchEvent(new Event("error"))
    await settle()
    expect(onError).not.toHaveBeenCalled()
    expect(image.alt).toBe("")
    response.reject(new Error("Image unavailable"))
    await vi.waitFor(() => expect(onError).toHaveBeenCalledOnce())
    expect(proxy).toHaveBeenCalledOnce()
    expect(image.style.visibility).toBe("hidden")
  })
  it("retries a failed Feed icon after the browser becomes available", async () => {
    const [revision, setRevision] = createSignal(1)
    const proxy = vi.fn(async () => proxyImage())
      .mockRejectedValueOnce(new Error("Browser disconnected"))
    const root = mount(() => (
      <Context>
        <ImageProxyContext value={proxy}>
          <ImageRequestContext value={{ get revision() {
            return revision()
          } }}
          >
            <FeedImageProvider feedId="images:cached" browserConnectionId="work">
              <FeedIcon icon="https://example.com/avatar.png" title="Images" />
            </FeedImageProvider>
          </ImageRequestContext>
        </ImageProxyContext>
      </Context>
    ))
    await settle()
    root.querySelector("img")!.dispatchEvent(new Event("error"))
    await settle()
    expect(proxy).toHaveBeenCalledWith("https://example.com/avatar.png", expect.any(AbortSignal), "images:cached", "work")
    await vi.waitFor(() => expect(root.querySelector("img")).toBeNull())
    setRevision(2)
    await settle()
    root.querySelector("img")!.dispatchEvent(new Event("error"))
    await settle()
    expect(root.querySelector("img")?.src.startsWith("blob:")).toBe(true)
    expect(proxy).toHaveBeenCalledTimes(2)
  })
  it("keeps daemon image requests and loaded blobs across browser changes", async () => {
    const [revision, setRevision] = createSignal(1)
    let signal: AbortSignal | undefined
    let finish!: (result: ReturnType<typeof proxyImage>) => void
    const proxy = vi.fn((_src: string, currentSignal: AbortSignal) => {
      signal = currentSignal
      return new Promise<ReturnType<typeof proxyImage>>((resolve) => {
        finish = resolve
      })
    })
    const root = mount(() => (
      <ImageProxyContext value={proxy}>
        <ImageRequestContext value={{ get revision() {
          return revision()
        } }}
        >
          <ProxiedImage src="https://example.com/avatar.png" />
        </ImageRequestContext>
      </ImageProxyContext>
    ))
    await settle()
    const image = root.querySelector("img")!
    image.dispatchEvent(new Event("error"))
    await settle()
    setRevision(2)
    await settle()
    expect(signal!.aborted).toBe(false)
    finish(proxyImage(false))
    await settle()
    image.dispatchEvent(new Event("load"))
    await settle()
    const loadedSrc = image.src
    expect(loadedSrc.startsWith("blob:")).toBe(true)
    setRevision(3)
    await settle()
    expect(image.src).toBe(loadedSrc)
    expect(image.style.visibility).toBe("")
    expect(proxy).toHaveBeenCalledOnce()
  })
  it("cancels offscreen image transport, retries on re-entry and retains completed blobs", async () => {
    const [active, setActive] = createSignal(true)
    const signals: AbortSignal[] = []
    const completions: ((value: ReturnType<typeof proxyImage>) => void)[] = []
    const proxy = vi.fn((_src: string, signal: AbortSignal) => {
      signals.push(signal)
      return new Promise<ReturnType<typeof proxyImage>>((resolve) => {
        completions.push(resolve)
      })
    })
    const root = mount(() => (
      <ImageProxyContext value={proxy}>
        <FeedImageProvider active={active()} feedId="images:cached">
          <ProxiedImage src="https://example.com/avatar.png" />
        </FeedImageProvider>
      </ImageProxyContext>
    ))
    await settle()
    const image = root.querySelector("img")!
    image.dispatchEvent(new Event("error"))
    await settle()
    expect(signals).toHaveLength(1)
    setActive(false)
    await settle()
    expect(signals[0]!.aborted).toBe(true)
    completions[0]!(proxyImage(false))
    await settle()
    expect(image.hasAttribute("src")).toBe(false)
    setActive(true)
    await settle()
    expect(signals).toHaveLength(2)
    completions[1]!(proxyImage(false))
    await settle()
    image.dispatchEvent(new Event("load"))
    await settle()
    const loadedSrc = image.src
    expect(loadedSrc.startsWith("blob:")).toBe(true)
    setActive(false)
    await settle()
    expect(image.src).toBe(loadedSrc)
    expect(image.style.visibility).toBe("")
    setActive(true)
    await settle()
    expect(image.src).toBe(loadedSrc)
    expect(proxy).toHaveBeenCalledTimes(2)
  })
  it("scopes images to their Feed and retries results from a retired browser", async () => {
    const [revision, setRevision] = createSignal(1)
    const attempts: { signal: AbortSignal, finish: (result: ReturnType<typeof proxyImage>) => void }[] = []
    const proxy = vi.fn((src: string, signal: AbortSignal, _feedId?: string) => {
      if (src.endsWith("/public.png"))
        return Promise.resolve(proxyImage(false))
      return new Promise<ReturnType<typeof proxyImage>>((resolve) => {
        attempts.push({ signal, finish: resolve })
      })
    })
    const root = mount(() => (
      <ImageProxyContext value={proxy}>
        <ImageRequestContext value={{ feedId: "images:cached", browserConnectionId: "work", get revision() {
          return revision()
        } }}
        >
          <ProxiedImage src="https://example.com/avatar.png" />
          <ProxiedImage src="https://example.com/public.png" appOwned />
        </ImageRequestContext>
      </ImageProxyContext>
    ))
    await settle()
    const [avatar, publicImage] = [...root.querySelectorAll("img")]
    avatar!.dispatchEvent(new Event("error"))
    publicImage!.dispatchEvent(new Event("error"))
    await settle()
    publicImage!.dispatchEvent(new Event("load"))
    await settle()
    expect(proxy).toHaveBeenCalledWith("https://example.com/avatar.png", expect.any(AbortSignal), "images:cached", "work")
    expect(proxy).toHaveBeenCalledWith("https://example.com/public.png", expect.any(AbortSignal), undefined, undefined)
    setRevision(2)
    await settle()
    expect(attempts[0]!.signal.aborted).toBe(false)
    expect(publicImage!.style.visibility).toBe("")
    attempts[0]!.finish(proxyImage())
    await settle()
    expect(avatar!.hasAttribute("src")).toBe(false)
    expect(attempts[0]!.signal.aborted).toBe(true)
    expect(attempts).toHaveLength(2)
    attempts[1]!.finish(proxyImage())
    await settle()
    expect(avatar!.src.startsWith("blob:")).toBe(true)
    avatar!.dispatchEvent(new Event("load"))
    await settle()
    setRevision(3)
    await settle()
    expect(avatar!.hasAttribute("src")).toBe(false)
    expect(publicImage!.style.visibility).toBe("")
    expect(attempts).toHaveLength(3)
  })
  it("preserves wide mark proportions in rows and previews through proxy fallback", async () => {
    const [src, setSrc] = createSignal("https://example.com/wide-mark.png")
    const proxy = vi.fn(async () => proxyImage(false))
    const root = mount(() => (
      <ImageProxyContext value={proxy}>
        <NewsItemAnnotation mark={{ src: src() }} />
        <NewsItemAnnotation mark={{ src: src() }} size="large" />
        <NewsItemAnnotation icon={{ kind: "thumbnail", src: src() }} />
      </ImageProxyContext>
    ))
    await settle()
    const [row, preview, thumbnail] = [...root.querySelectorAll("img")] as [HTMLImageElement, HTMLImageElement, HTMLImageElement]
    expect(thumbnail.getAttribute("fetchpriority")).toBe("low")
    const load = (image: HTMLImageElement, width: number, height: number) => {
      Object.defineProperties(image, {
        naturalWidth: { configurable: true, value: width },
        naturalHeight: { configurable: true, value: height },
      })
      image.dispatchEvent(new Event("load"))
    }
    expect(row.parentElement!.style.width).toBe("1rem")
    expect(preview.parentElement!.style.width).toBe("1.25rem")
    for (const image of [row, preview, thumbnail])
      load(image, 72, 42)
    await settle()
    expect(Number.parseFloat(row.parentElement!.style.width)).toBeCloseTo(72 / 42)
    expect(Number.parseFloat(preview.parentElement!.style.width)).toBeCloseTo(1.25 * 72 / 42)
    expect(thumbnail.parentElement!.style.width).toBe("")
    row.dispatchEvent(new Event("error"))
    await settle()
    await vi.waitFor(() => expect(row.src.startsWith("blob:")).toBe(true))
    expect(Number.parseFloat(row.parentElement!.style.width)).toBeCloseTo(72 / 42)
    load(row, 72, 42)
    await settle()
    expect(Number.parseFloat(row.parentElement!.style.width)).toBeCloseTo(72 / 42)
    setSrc("https://example.com/square-mark.png")
    await settle()
    expect(row.parentElement!.style.width).toBe("1rem")
    load(row, 42, 42)
    load(preview, 42, 42)
    await settle()
    expect(row.parentElement!.style.width).toBe("1rem")
    expect(preview.parentElement!.style.width).toBe("1.25rem")
    load(row, 420, 42)
    await settle()
    expect(row.parentElement!.style.width).toBe("3rem")
  })
  it("reuses semantic mark calibration for fresh accessor arrays and recalibrates changed images", async () => {
    vi.mocked(getSemanticImageScale).mockClear()
    let finishCalibration: (scale: number) => void = () => {}
    vi.mocked(getSemanticImageScale).mockImplementationOnce(() => new Promise((resolve) => {
      finishCalibration = resolve
    }))
    const [state, setState] = createStore({ items: [{ url: "https://example.com/a", title: ["Alpha"], mark: { src: "https://example.com/mark.png" } }] })
    function Scale() {
      return (
        <FeedMarkScaleProvider items={state.items.map((value, index) => ({ value, position: index + 1 }))} feedKey="feed">
          <NewsItemAnnotation mark={state.items[0]!.mark} />
        </FeedMarkScaleProvider>
      )
    }
    const root = mount(() => <Scale />)
    await settle()
    const image = root.querySelector("img")!
    image.dispatchEvent(new Event("load"))
    await settle()
    expect(image.style.visibility).toBe("hidden")
    finishCalibration(1.25)
    await settle()
    await vi.waitFor(() => expect(image.style.transform).toBe("scale(1.25)"))
    expect(image.style.visibility).toBe("")
    expect(image.style.transform).toBe("scale(1.25)")
    expect(getSemanticImageScale).toHaveBeenCalledTimes(1)
    setState((d) => {
      d.items[0]!.title = ["Changed"]
    })
    await settle()
    expect(image.style.transform).toBe("scale(1.25)")
    expect(getSemanticImageScale).toHaveBeenCalledTimes(1)
    vi.mocked(getSemanticImageScale).mockRejectedValueOnce(new Error("Unavailable"))
    setState((d) => {
      d.items[0]!.mark.src = "https://example.com/new.png"
    })
    await settle()
    await vi.waitFor(() => expect(getSemanticImageScale).toHaveBeenCalledTimes(2))
    await vi.waitFor(() => expect(image.style.transform).toBe(""))
    image.dispatchEvent(new Event("load"))
    await settle()
    expect(image.style.visibility).toBe("")
    expect(image.style.transform).toBe("")
  })
  it("cancels semantic image analysis on exit and retains calibration on re-entry", async () => {
    const [active, setActive] = createSignal(true)
    vi.mocked(getSemanticImageScale).mockClear()
    vi.mocked(getSemanticImageScale).mockImplementationOnce(() => new Promise(() => {}))
    const root = mount(() => (
      <FeedImageProvider active={active()}>
        <FeedMarkScaleProvider items={[{ position: 1, value: { title: ["Item"], url: "https://example.com/item", mark: { src: "https://example.com/mark.png" } } }]} feedKey="feed">
          <NewsItemAnnotation mark={{ src: "https://example.com/mark.png" }} />
        </FeedMarkScaleProvider>
      </FeedImageProvider>
    ))
    await settle()
    const signal = vi.mocked(getSemanticImageScale).mock.calls[0]![2]!.signal!
    setActive(false)
    await settle()
    expect(signal.aborted).toBe(true)
    expect(getSemanticImageScale).toHaveBeenCalledOnce()
    setActive(true)
    await settle()
    const image = root.querySelector("img")!
    image.dispatchEvent(new Event("load"))
    await settle()
    expect(image.style.transform).toBe("scale(1.25)")
    setActive(false)
    await settle()
    expect(image.style.transform).toBe("scale(1.25)")
    expect(image.style.visibility).toBe("")
  })
  it("renders Markdown headings, lists and aligned tables without executable HTML or URL schemes", async () => {
    const root = mount(() => <Markdown markdown={"# Heading\n\nA &amp; B **bold** `&amp;`\n\n[Good](https://example.com) [Bad](javascript&#58;alert%281%29)\n\n<img src=x onerror=alert(1)>\n\n3. Ordered item\n\n- Unordered item\n\n|Name|Value|\n|:---|---:|\n|Row|1|"} />)
    await settle()
    expect(root.querySelector("h1")?.textContent).toBe("Heading")
    expect(root.textContent).toContain("A & B bold &amp;")
    expect(root.querySelector("strong")?.textContent).toBe("bold")
    expect(root.querySelector("table td")?.textContent).toBe("Row")
    expect(root.querySelector<HTMLOListElement>("ol")?.start).toBe(3)
    expect(root.querySelector("ul li")?.textContent).toBe("Unordered item")
    expect(root.querySelector<HTMLElement>("th")?.style.textAlign).toBe("left")
    expect(root.querySelector<HTMLElement>("td:nth-child(2)")?.style.textAlign).toBe("right")
    expect(root.querySelector("[align]")).toBeNull()
    expect(root.querySelector("[onerror],script")).toBeNull()
    expect(root.querySelector("a[href=\"https://example.com\"]")).not.toBeNull()
    expect([...root.querySelectorAll("a")].find(a => a.textContent === "Bad")?.hasAttribute("href")).toBe(false)
  })
  it.each([false, true])("retains virtual row nodes and focus through reordering with flowRows=%s", async (flowRows) => {
    const [state, setState] = createStore({ items: [{ id: "a", title: "Alpha" }, { id: "b", title: "Beta" }, { id: "c", title: "Gamma" }] })
    const scroller = document.createElement("div")
    document.body.append(scroller)
    Object.defineProperties(scroller, { clientWidth: { value: 400 }, clientHeight: { value: 180 } })
    let rows = 0
    const root = mount(() => (
      <VirtualList
        items={state.items}
        scrollElement={scroller}
        estimateSize={60}
        flowRows={flowRows}
        getItemKey={item => item.id}
        renderItem={(item, index) => {
          rows++
          return (
            <label data-id={item().id}>
              <span>{String(index())}</span>
              <input value={item().title} />
            </label>
          )
        }}
      />
    ))
    await settle()
    const alpha = root.querySelector<HTMLInputElement>("[data-id=\"a\"] input")!
    expect(alpha).not.toBeNull()
    alpha.focus()
    alpha.setSelectionRange(1, 3)
    setState((d) => {
      d.items = [{ id: "b", title: "Beta changed" }, { id: "a", title: "Alpha" }, { id: "c", title: "Gamma" }]
    })
    await settle()
    expect(rows).toBe(3)
    expect(root.querySelector("[data-id=\"a\"] input")).toBe(alpha)
    expect(document.activeElement).toBe(alpha)
    expect(alpha.selectionStart).toBe(1)
    expect(Array.from(root.querySelectorAll("[data-id]"), row => row.getAttribute("data-id"))).toEqual(["b", "a", "c"])
    expect(root.querySelector<HTMLInputElement>("[data-id=\"b\"] input")?.value).toBe("Beta changed")
  })
})
