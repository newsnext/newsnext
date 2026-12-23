/** @jest-environment happy-dom */
import { render } from "@solidjs/web"
import { flush } from "solid-js"
import { expect, it, onTestFinished, vi } from "bun:test"
import { LiveCardIdentityContext } from "@/components/live-card/live-card-identity-context"
import { createMarkdownPreview, ItemPreviewDialog } from "./item-preview"

vi.mock("@/hooks/use-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock("@/hooks/use-hotkeys", () => ({ useHotkeys: () => {} }))

it("renders release headings, lists and links in the expanded preview", async () => {
  const item = {
    title: ["Release"],
    url: "https://example.com/release",
    content: { markdown: "## Release\n\n### Highlights\n\n* Fix [#1](https://example.com/1)" },
  }
  const dispose = render(() => (
    <LiveCardIdentityContext value={{ title: ["Feed"], color: "blue" }}>
      <ItemPreviewDialog open item={item} index={0} onIndexChange={() => {}} onClose={() => {}} />
    </LiveCardIdentityContext>
  ), document.body)
  onTestFinished(dispose)
  await vi.waitFor(() => expect(document.querySelector("article h3")?.textContent).toBe("Highlights"))
  expect(document.querySelector("article ul li a")?.getAttribute("href")).toBe("https://example.com/1")
  const surface = document.querySelector("article")!.closest(".dialog-surface")!
  expect(surface.classList.contains("curve-shell")).toBe(true)
  expect(surface.classList.contains("p-(--inset-shell)")).toBe(false)
})

it("retries a failed Markdown import on the next preview and reuses the successful renderer", async () => {
  const load = vi.fn(() => import("@newsnext/ui/components/markdown")).mockRejectedValueOnce(new Error("Offline"))
  const Preview = createMarkdownPreview(load)
  const root = document.createElement("div")
  const mount = () => render(() => <Preview markdown="## Release" />, root)
  const close = mount()
  await new Promise(resolve => setTimeout(resolve, 0))
  flush()
  await vi.waitFor(() => expect(root.textContent).toBe("## Release"))
  expect(load).toHaveBeenCalledTimes(1)
  close()
  const closeSecond = mount()
  await vi.waitFor(() => expect(root.querySelector("h2")?.textContent).toBe("Release"))
  closeSecond()
  onTestFinished(mount())
  await vi.waitFor(() => expect(root.querySelector("h2")?.textContent).toBe("Release"))
  expect(load).toHaveBeenCalledTimes(2)
})
