/** @jest-environment happy-dom */
import { render } from "@solidjs/web"
import { createSignal, flush } from "solid-js"
import { expect, it } from "bun:test"
import { CardBackContent, CardPanel, CardShell } from "./card-shell"

it("clips the card material without cutting off the Board shadow or card controls", () => {
  const root = document.createElement("div")
  const dispose = render(() => (
    <div class="board-card">
      <CardShell header={<button>Settings</button>}>
        <CardPanel>Feed</CardPanel>
      </CardShell>
    </div>
  ), root)
  try {
    flush()
    const shell = root.querySelector<HTMLElement>("[data-card-shell]")!
    const surface = shell.querySelector<HTMLElement>("[data-card-surface]")!
    expect(shell.classList.contains("curve-shell")).toBe(true)
    expect(shell.classList.contains("clip-squircle")).toBe(false)
    expect(surface.classList.contains("clip-squircle")).toBe(true)
    expect(surface.contains(shell.querySelector("button"))).toBe(false)
  } finally {
    dispose()
  }
})

it("keeps both card faces on the same inset and transfers clipping to the scroller only when it stands alone", () => {
  const root = document.createElement("div")
  const [status, setStatus] = createSignal(false)
  const dispose = render(() => (
    <>
      <CardShell header={<header>Feed</header>}>
        <CardPanel clipOnChild={!status()}>
          {status() && <div role="status">Refreshing</div>}
          <div data-scroll />
        </CardPanel>
      </CardShell>
      <CardShell header={<header>Settings</header>}>
        <CardBackContent>Settings</CardBackContent>
      </CardShell>
    </>
  ), root)
  try {
    flush()
    const faces = root.querySelectorAll("[data-card-shell]")
    expect(faces).toHaveLength(2)
    for (const face of faces) {
      const header = face.querySelector("header")!
      expect(header.parentElement!.classList.contains("p-(--inset-shell)")).toBe(true)
      expect(face.querySelector<HTMLElement>("[data-card-surface]")!.classList.contains("curve-shell")).toBe(true)
      expect(face.querySelector<HTMLElement>("[data-card-panel]")!.classList.contains("curve-panel")).toBe(true)
    }
    const back = faces[1]!.querySelector("[tabindex]")!
    expect(back.classList.contains("curve-inherit")).toBe(true)
    expect(back.firstElementChild!.classList.contains("p-(--inset-panel)")).toBe(true)
    const panel = root.querySelector("[data-scroll]")!.parentElement!
    expect(panel.classList.contains("overflow-hidden")).toBe(false)
    setStatus(true)
    flush()
    expect(panel.classList.contains("overflow-hidden")).toBe(true)
  } finally {
    dispose()
  }
})
