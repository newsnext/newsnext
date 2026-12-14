/** @jest-environment happy-dom */
import { render } from "@solidjs/web"
import { flush } from "solid-js"
import { afterEach, expect, it, vi } from "bun:test"

const navigate = vi.fn(async () => {})
vi.mock("@tanstack/solid-router", () => ({
  useParams: () => () => ({ boardId: "b" }),
  useSearch: () => () => ({}),
  useNavigate: () => navigate,
}))
vi.mock("@/hooks/use-hotkeys", () => ({ useHotkeys: () => {} }))
vi.mock("@/hooks/use-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock("@/components/board-dialog", () => ({ BoardDialog: () => null }))
vi.mock("@/store/settings", () => ({ currentBoardId: () => "b" }))
vi.mock("@/store/board", () => ({
  boards: () => ["a", "b", "c"].map((id, index) => ({ id, name: id, color: ["pink", "blue", "green"][index] })),
  createBoard: vi.fn(),
  createBoardFromOpml: vi.fn(),
  deleteBoard: vi.fn(),
  updateBoard: vi.fn(),
}))
const { BoardNav } = await import("./board-nav")
let dispose: (() => void) | undefined
afterEach(() => {
  dispose?.()
  document.body.replaceChildren()
  navigate.mockClear()
  vi.restoreAllMocks()
})

function setup() {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(200, 20, 96, 40))
  const root = document.createElement("div")
  const style = document.createElement("style")
  style.textContent = "[data-board-tab] { margin-left: 4px; margin-right: 4px }"
  document.body.append(style)
  document.body.append(root)
  dispose = render(() => <BoardNav onNotify={vi.fn()} />, root)
  flush()
  const nav = root.querySelector<HTMLElement>("[data-board-nav]")!
  vi.spyOn(nav, "getBoundingClientRect").mockReturnValue(new DOMRect(200, 20, 140, 40))
  const track = nav.querySelector<HTMLElement>(".board-nav-track")!
  const trigger = track.parentElement!.parentElement!
  const items = [...track.children]
  const send = (type: string, clientY: number) => {
    trigger.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, isPrimary: true, button: 0, clientX: 248, clientY }))
    flush()
  }
  const finish = () => {
    nav.dispatchEvent(Object.assign(new Event("animationend", { bubbles: true }), { animationName: "board-nav-settle" }))
    flush()
  }
  return { nav, track, items, send, finish }
}

it("moves the same labels and indicator into a column and back on release", () => {
  const { nav, track, items, send, finish } = setup()
  const indicator = track.querySelector(".board-nav-indicator")!
  expect(indicator.classList.contains("blue")).toBe(true)
  send("pointerdown", 40)
  send("pointermove", 80)
  expect(indicator.classList.contains("green")).toBe(true)
  expect(nav.hasAttribute("data-board-column")).toBe(true)
  expect(nav.hasAttribute("data-cover-create")).toBe(true)
  expect(nav.style.getPropertyValue("--strip-left")).toBe("0px")
  expect(nav.style.getPropertyValue("--strip-right")).toBe("-36px")
  expect(nav.querySelectorAll(".board-nav-track")).toHaveLength(1)
  expect(track.querySelector("[data-selected]")?.textContent).toBe("c")
  expect(navigate).not.toHaveBeenCalled()
  send("pointerup", 80)
  expect(navigate).toHaveBeenCalledWith(expect.objectContaining({ params: { boardId: "c" } }))
  expect(nav.hasAttribute("data-cover-create")).toBe(false)
  expect(indicator.classList.contains("green")).toBe(true)
  expect(track.style.transform).toBe("translateY(-40px)")
  expect(nav.dataset.boardNav).toBe("collapsing")
  expect(track.querySelector("[aria-current=page]")?.textContent).toBe("c")
  track.dispatchEvent(Object.assign(new Event("animationend", { bubbles: true }), { animationName: "board-label-enter" }))
  flush()
  expect(nav.dataset.boardNav).toBe("collapsing")
  finish()
  expect(nav.dataset.boardNav).toBe("compact")
  expect(track.querySelector<HTMLElement>("[data-board-tab]")!.style.order).toBe("")
  expect(nav.querySelector(".board-nav-track")).toBe(track)
  for (const item of items)
    expect(item.parentElement).toBe(track)
})

it("keeps the previous label anchored on upward drag and ignores a stale finish during re-entry", () => {
  const { nav, track, send, finish } = setup()
  send("pointerdown", 40)
  send("pointermove", 10)
  expect(track.style.top).toBe("-40px")
  expect(track.querySelector("[data-selected]")?.textContent).toBe("a")
  expect(track.querySelector(".board-nav-indicator.pink")).not.toBeNull()
  send("pointercancel", 10)
  expect(track.querySelector(".board-nav-indicator.blue")).not.toBeNull()
  expect(track.style.transform).toBe("translateY(-40px)")
  send("pointerdown", 40)
  send("pointermove", 80)
  finish()
  expect(nav.dataset.boardNav).toBe("expanded")
  expect(track.querySelector("[data-selected]")?.textContent).toBe("c")
  send("pointermove", 40)
  send("pointerup", 40)
  finish()
  expect(nav.dataset.boardNav).toBe("compact")
  expect(track.querySelector("[aria-current=page]")?.textContent).toBe("b")
  expect(navigate).not.toHaveBeenCalled()
})
