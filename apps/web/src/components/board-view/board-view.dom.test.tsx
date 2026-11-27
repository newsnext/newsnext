/** @jest-environment happy-dom */
import type { Board, BoardLayer } from "@/lib/board"
import { render } from "@solidjs/web"
import { createEffect, createMemo, createSignal, flush, onSettled, resolve, untrack } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test"
import { BoardView } from "./index"

const probe = vi.hoisted(() => ({ mounts: [] as string[], ready: (): boolean => true, desktopReady: vi.fn() }))
vi.mock("@tanstack/solid-router", () => ({ useNavigate: () => vi.fn() }))
vi.mock("@/store/board", () => ({ moveLiveCard: vi.fn() }))
vi.mock("@/store/settings", () => ({ shortcutSettings: () => ({ toggleNextLayer: null }) }))
vi.mock("@/hooks/use-desktop-ready", () => ({
  useDesktopReady: (ready: () => boolean) => {
    createEffect(ready, currentReady => probe.desktopReady(currentReady))
  },
}))
vi.mock("@atlaskit/pragmatic-drag-and-drop/adapter/element-adapter", () => ({ dropTargetForElements: () => () => {} }))
vi.mock("@/hooks/use-board-scroll-restoration", () => ({
  useBoardScrollRestoration: (props: { contentReady: boolean, viewKey: string, onReady?: (key: string) => void }) => {
    const ready = createMemo(() => props.contentReady && probe.ready())
    createEffect(() => [ready(), props.viewKey, props.onReady] as const, ([value, key, notify]) => {
      if (value)
        notify?.(key)
    })
    return ready
  },
}))
vi.mock("@/components/now-layer/index", () => ({
  NowLayer: (props: { boardId: string, active: boolean, viewReady: boolean }) => {
    probe.mounts.push(`now:${untrack(() => props.boardId)}`)
    return <input data-board={props.boardId} data-active={String(props.active)} data-view-ready={String(props.viewReady)} />
  },
}))
vi.mock("@/components/next-layer/index", () => ({
  NextLayer: (props: { boardId: string, onReady: () => void }) => {
    probe.mounts.push(`next:${untrack(() => props.boardId)}`)
    onSettled(() => props.onReady())
    return <iframe title={props.boardId} srcdoc="<p>Widget</p>" />
  },
}))
vi.mock("./scatter-card-layer", () => ({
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
  probe.mounts.length = 0
  probe.ready = () => true
  probe.desktopReady.mockClear()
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
  const board = createMemo(() => ({ id: boardId(), nowLayer: { liveCards: [] } }) as unknown as Board)
  const root = document.createElement("div")
  document.body.append(root)
  disposers.push(render(() => <BoardView board={board()} layer={layer()} />, root))
  return { root, setBoardId, setLayer }
}
function enter(root: HTMLElement) {
  root.querySelector<HTMLButtonElement>("[data-state=active] [data-enter]")!.click()
}
describe("board navigation ownership", () => {
  it("reports desktop readiness once content settles while keeping layout motion disabled until entrance completes", async () => {
    const [ready, setReady] = createSignal(false)
    probe.ready = ready
    const { root } = mountBoard()
    await settle()
    expect(probe.desktopReady).toHaveBeenLastCalledWith(false)
    setReady(true)
    await settle()
    expect(probe.desktopReady).toHaveBeenLastCalledWith(true)
    expect(root.querySelector("input")?.getAttribute("data-view-ready")).toBe("false")
    enter(root)
    await settle()
    expect(root.querySelector("input")?.getAttribute("data-view-ready")).toBe("true")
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
    setLayer("next")
    await settle()
    enter(root)
    await settle()
    const frame = root.querySelector("iframe")
    setLayer("now")
    await settle()
    expect(root.querySelector("[data-state=outgoing] iframe")).toBe(frame)
    expect(root.querySelector("[data-state=active] input")).not.toBe(original)
    expect(probe.mounts).toEqual(["now:a", "next:a", "now:a"])
  })
})
