/** @jest-environment happy-dom */
import type { BoardLayoutProps } from "./layer-layout"
import type { BoardVisit } from "@/hooks/use-board-scroll-restoration"
import type { BoardLayer } from "@/lib/board"
import { render } from "@solidjs/web"
import { createEffect, createMemo, createSignal, flush, onSettled, resolve, untrack } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test"
import { getSortableData } from "@/lib/board/sortable-data"
import { BoardView } from "./index"

interface DropEvent {
  source: { data: ReturnType<typeof getSortableData> }
}
let dropTarget: {
  canDrop: (event: DropEvent) => boolean
  onDrop: (event: DropEvent) => void
}
const probe = vi.hoisted(() => ({ move: vi.fn(async () => {}), mounts: [] as string[], ready: (): boolean => true }))
vi.mock("@tanstack/solid-router", () => ({ useNavigate: () => vi.fn() }))
vi.mock("@/store/board-item", () => ({ moveBoardItem: probe.move }))
vi.mock("@/store/settings", () => ({ shortcutSettings: () => ({ toggleNextLayer: null }) }))
vi.mock("@atlaskit/pragmatic-drag-and-drop/adapter/element-adapter", () => ({ dropTargetForElements: (handlers: typeof dropTarget) => {
  dropTarget = handlers
  return () => {}
} }))
vi.mock("@/hooks/use-board-scroll-restoration", () => ({
  useBoardScrollRestoration: (props: { canRestore: boolean, visit: BoardVisit, onReady: (visit: BoardVisit) => void }) => {
    const ready = createMemo(() => props.canRestore && probe.ready())
    createEffect(() => [ready(), props.visit, props.onReady] as const, ([value, visit, notify]) => {
      if (value)
        notify(visit)
    })
  },
}))
vi.mock("@/components/now-layer/index", () => ({
  NowLayer: (props: BoardLayoutProps) => {
    probe.mounts.push(`now:${untrack(() => props.boardId)}`)
    onSettled(() => props.onLayoutReady())
    return <input data-board={props.boardId} data-active={String(props.active)} data-view-ready={String(props.entered)} />
  },
}))
vi.mock("@/components/next-layer/index", () => ({
  NextLayer: (props: BoardLayoutProps) => {
    probe.mounts.push(`next:${untrack(() => props.boardId)}`)
    onSettled(() => props.onLayoutReady())
    return <iframe data-active={String(props.active)} data-view-ready={String(props.entered)} title={props.boardId} srcdoc="<p>Widget</p>" />
  },
}))
vi.mock("./scatter-card-layer", async importOriginal => ({
  ...await importOriginal<typeof import("./scatter-card-layer")>(),
  ScatterCardLayer: (props: { state: string, children: import("@solidjs/web").JSX.Element, onEnterComplete: () => void, onExitComplete: () => void }) => (
    <section data-state={props.state}>
      <button data-enter onClick={() => props.onEnterComplete()}>Enter</button>
      <button data-exit onClick={() => props.onExitComplete()}>Exit</button>
      {props.children}
    </section>
  ),
}))
const disposers: Array<() => void> = []
beforeEach(() => {
  probe.move.mockClear()
  probe.mounts.length = 0
  probe.ready = () => true
})
afterEach(() => {
  disposers.splice(0).forEach(dispose => dispose())
  document.body.replaceChildren()
})

async function settle() {
  flush()
  await resolve(() => undefined)
  flush()
  await Promise.resolve()
}
function mountBoard() {
  const [boardId, setBoardId] = createSignal("a")
  const [layer, setLayer] = createSignal<BoardLayer>("now")
  const root = document.createElement("div")
  document.body.append(root)
  disposers.push(render(() => <BoardView boardId={boardId()} layer={layer()} />, root))
  return { root, setBoardId, setLayer }
}
function enter(root: HTMLElement) {
  root.querySelector<HTMLButtonElement>("[data-state=active] [data-enter]")!.click()
}
describe("board navigation ownership", () => {
  it("rechecks the destination on drop and ignores same-board cards and Widgets with matching IDs", async () => {
    const { setBoardId } = mountBoard()
    await settle()
    const card = { source: { data: getSortableData({ kind: "card", boardId: "b", id: "shared" }, "search", new AbortController().signal) } }
    const widget = { source: { data: getSortableData({ kind: "widget", boardId: "b", id: "shared" }, "grid", new AbortController().signal) } }
    const target = dropTarget
    expect(target.canDrop(card)).toBe(true)
    expect(target.canDrop(widget)).toBe(false)
    target.onDrop(widget)
    setBoardId("b")
    await settle()
    expect(dropTarget).toBe(target)
    expect(target.canDrop(card)).toBe(false)
    target.onDrop(card)
    expect(probe.move).not.toHaveBeenCalled()
    setBoardId("c")
    await settle()
    target.onDrop(card)
    expect(probe.move).toHaveBeenCalledExactlyOnceWith(card.source.data, "c")
  })
  it("keeps layout motion disabled until content settles and entrance completes", async () => {
    const [ready, setReady] = createSignal(false)
    probe.ready = ready
    const { root } = mountBoard()
    await settle()
    const input = root.querySelector("input")!
    expect(input.dataset.active).toBe("false")
    enter(root)
    await settle()
    expect(input.dataset.viewReady).toBe("false")
    setReady(true)
    await settle()
    expect(input.dataset.active).toBe("true")
    expect(input.dataset.viewReady).toBe("false")
    enter(root)
    await settle()
    expect(input.dataset.viewReady).toBe("true")
  })
  it("keeps the departing card tree and its draft instead of remounting it for exit", async () => {
    const { root, setBoardId } = mountBoard()
    await settle()
    enter(root)
    await settle()
    const input = root.querySelector<HTMLInputElement>("input")!
    input.value = "Unfinished draft"
    setBoardId("b")
    await settle()
    expect(root.querySelector("[data-state=outgoing] input")).toBe(input)
    expect(input.dataset.active).toBe("false")
    expect(root.querySelector("[data-state=active] input")?.getAttribute("data-active")).toBe("true")
    expect(input.value).toBe("Unfinished draft")
    expect(probe.mounts).toEqual(["now:a", "now:b"])
    const staleExit = root.querySelector<HTMLButtonElement>("[data-state=outgoing] [data-exit]")!
    enter(root)
    await settle()
    const second = root.querySelector("[data-state=active] input")
    setBoardId("c")
    await settle()
    expect(root.querySelector("[data-state=outgoing] input")).toBe(second)
    staleExit.click()
    await settle()
    expect(root.querySelector("[data-state=outgoing] input")).toBe(second)
    expect(probe.mounts).toEqual(["now:a", "now:b", "now:c"])
  })
  it("keeps the existing departure when a not-ready incoming board is interrupted", async () => {
    const [ready, setReady] = createSignal(true)
    probe.ready = ready
    const { root, setBoardId } = mountBoard()
    await settle()
    enter(root)
    await settle()
    const input = root.querySelector("input")
    setReady(false)
    setBoardId("b")
    await settle()
    setBoardId("c")
    await settle()
    expect(root.querySelector("[data-state=outgoing] input")).toBe(input)
    expect(root.querySelector("[data-state=active] input")?.getAttribute("data-board")).toBe("c")
    expect(root.querySelectorAll("section")).toHaveLength(2)
    expect(probe.mounts).toEqual(["now:a", "now:b", "now:c"])
  })
  it("retains the outgoing widget iframe while giving a layer revisit a fresh owner", async () => {
    const { root, setLayer } = mountBoard()
    await settle()
    enter(root)
    await settle()
    const original = root.querySelector("input")
    const [ready, setReady] = createSignal(false)
    probe.ready = ready
    setLayer("next")
    await vi.waitFor(() => expect(root.querySelector("iframe")).not.toBeNull())
    await settle()
    const frame = root.querySelector("iframe")!
    expect(frame.dataset.active).toBe("false")
    setReady(true)
    await settle()
    expect(frame.dataset.active).toBe("true")
    root.querySelector<HTMLButtonElement>("[data-state=outgoing] [data-enter]")!.click()
    await settle()
    expect(frame.dataset.viewReady).toBe("false")
    enter(root)
    await settle()
    expect(frame.dataset.viewReady).toBe("true")
    setLayer("now")
    await settle()
    expect(root.querySelector("[data-state=outgoing] iframe")).toBe(frame)
    expect(frame.dataset.active).toBe("false")
    expect(frame.dataset.viewReady).toBe("false")
    expect(root.querySelector("[data-state=active] input")).not.toBe(original)
    expect(probe.mounts).toEqual(["now:a", "next:a", "now:a"])
  })
})
