/** @jest-environment happy-dom */
import { afterEach, expect, it, vi } from "bun:test"
import { createReader } from "./reader"

const options = { enabled: true, dark: false, reduceMotion: true, textScale: 1, label: "Reader Mode" }
const paragraph = "A reader should preserve the complete article and its images while removing navigation, advertisements, and other distractions. The original page must remain available when reading mode is closed. "

function article(): void {
  document.head.innerHTML = `<title>Reading without distractions</title><meta name="author" content="An author"><meta property="og:image" content="/cover.jpg">`
  document.body.innerHTML = `<nav>Navigation</nav><article><h1>Reading without distractions</h1>
    <p>${paragraph.repeat(4)}</p><p>${paragraph.repeat(4)}</p>
    <img src="/cover.jpg" srcset="/cover.jpg 1x" onerror="alert(1)"><a href="/next">Next article</a>
    <a href="javascript:alert(1)">Unsafe link</a></article>`
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  document.querySelector("newsnext-reader")?.remove()
  document.head.innerHTML = ""
  document.body.innerHTML = ""
})

it("extracts and sanitizes a reading surface while preserving the live document", async () => {
  article()
  const original = document.body.firstElementChild
  const originalHTML = document.body.innerHTML
  const scroll = vi.spyOn(window, "scrollTo")
  vi.spyOn(window, "scrollY", "get").mockReturnValue(420)
  const reader = createReader()
  expect(await reader(options)).toBe(true)
  expect(document.body.innerHTML).toBe(originalHTML)
  const shadow = document.querySelector("newsnext-reader")!.shadowRoot!
  expect(shadow.querySelector("h1")?.textContent).toBe("Reading without distractions")
  expect(shadow.querySelector("article")?.textContent).toContain(paragraph.trim())
  expect(shadow.querySelectorAll("img")).toHaveLength(1)
  expect(shadow.querySelector("[onerror], [srcset], [href^='javascript:'], script, iframe")).toBeNull()
  expect(shadow.querySelector("article a")?.getAttribute("href")).toBe(new URL("/next", document.baseURI).href)
  expect(document.body.firstElementChild).toBe(original)
  expect(await reader({ ...options, dark: true, textScale: 1.2 })).toBe(true)
  expect(shadow.querySelector("dialog")?.dataset.dark).toBe("true")
  expect(await reader({ ...options, enabled: false })).toBe(false)
  expect(document.querySelector("newsnext-reader")).toBeNull()
  expect(document.body.innerHTML).toBe(originalHTML)
  expect(scroll).toHaveBeenLastCalledWith({ left: 0, top: 420, behavior: "instant" })
})

it("waits for dynamically loaded articles and cancels a pending activation", async () => {
  vi.useFakeTimers()
  document.body.innerHTML = "<p>Loading…</p>"
  const reader = createReader()
  const canceled = reader(options)
  await reader({ ...options, enabled: false })
  expect(await canceled).toBe(false)
  const pending = reader(options)
  article()
  await vi.advanceTimersByTimeAsync(300)
  expect(await pending).toBe(true)
  await reader({ ...options, enabled: false })
  expect(vi.getTimerCount()).toBe(0)
})

it("keeps the page intact when no article becomes available", async () => {
  vi.useFakeTimers()
  document.body.innerHTML = "<p>A sign-in page</p>"
  const reader = createReader()
  const pending = reader(options)
  await vi.advanceTimersByTimeAsync(6000)
  expect(await pending).toBe(false)
  expect(document.querySelector("newsnext-reader")).toBeNull()
  expect(document.body.textContent).toBe("A sign-in page")
  expect(vi.getTimerCount()).toBe(0)
})

it("reverses interrupted transitions without a stale close removing the reopened reader", async () => {
  article()
  const animations: { finish: () => void }[] = []
  vi.spyOn(Element.prototype, "animate").mockImplementation(() => {
    let finish!: () => void
    const finished = new Promise<void>((resolve) => {
      finish = resolve
    })
    animations.push({ finish })
    return { finished, cancel: finish } as unknown as Animation
  })
  const reader = createReader()
  const entering = reader({ ...options, reduceMotion: false })
  await Promise.resolve()
  const leaving = reader({ ...options, enabled: false, reduceMotion: false })
  const reopening = reader({ ...options, reduceMotion: false })
  for (const animation of animations)
    animation.finish()
  await Promise.all([entering, leaving, reopening])
  expect(document.querySelectorAll("newsnext-reader")).toHaveLength(1)
  const dialog = document.querySelector("newsnext-reader")!.shadowRoot!.querySelector("dialog")!
  expect(dialog.open).toBe(true)
  expect(dialog.style.opacity).toBe("1")
  const calls = animations.length
  await reader({ ...options, dark: true, reduceMotion: false })
  expect(animations).toHaveLength(calls)
  await reader({ ...options, enabled: false })
})
