/** @jest-environment happy-dom */
import type { Board } from "@/lib/board"
import { render } from "@solidjs/web"
import { createSignal, flush } from "solid-js"
import { expect, it, onTestFinished, vi } from "bun:test"
import { I18nRuntimeContext } from "@/lib/i18n"

const create = vi.fn(async () => ({ boardId: "new" }))
const update = vi.fn(async () => {})
const remove = vi.fn(async () => {})
vi.mock("@/lib/actions", () => ({ actions: { board: { create, update, delete: remove } } }))
const { BoardDialog } = await import("./board-dialog")

const boards: Board[] = ["work", "home"].map(id => ({
  id,
  name: id,
  layer: "now",
  color: "blue",
  createdAt: 1,
  nowLayer: { liveCards: [] },
  nextLayer: { liveWidgets: id === "work" ? [{ liveWidgetId: "w", widgetId: "notes", createdAt: 1, layout: { width: 2, height: 2 } }] : [] },
}))

async function mount(mode: "create" | "edit") {
  const [currentBoards, setBoards] = createSignal(boards)
  const close = vi.fn()
  const created = vi.fn()
  const deleted = vi.fn(async () => {})
  const root = document.createElement("div")
  document.body.append(root)
  const dispose = render(() => (
    <I18nRuntimeContext value={{ locale: "en", preference: "en" }}>
      <BoardDialog boards={currentBoards()} target={{ mode, sourceBoardId: "work" }} onClose={close} onCreated={created} onDeleted={deleted} />
    </I18nRuntimeContext>
  ), root)
  onTestFinished(() => {
    dispose()
    root.remove()
    vi.clearAllMocks()
  })
  await vi.waitFor(() => expect(document.querySelector("#board-name")).toBeTruthy())
  const dialog = document.querySelector<HTMLElement>("[role=dialog]")!
  const button = (text: string) => [...dialog.querySelectorAll("button")].find(item => item.textContent?.trim() === text)!
  function click(text: string) {
    button(text).click()
    flush()
  }
  function fill(selector: string, value: string) {
    const input = dialog.querySelector<HTMLInputElement>(selector)!
    input.value = value
    input.dispatchEvent(new Event("input", { bubbles: true }))
    flush()
  }
  return { button, click, close, created, deleted, dialog, fill, setBoards }
}

it("only creates a named board with a valid collection interval and the chosen appearance", async () => {
  const { button, click, close, created, dialog, fill } = await mount("create")
  expect(button("Create").disabled).toBe(true)
  fill("#board-name", "  Inbox  ")
  dialog.querySelector<HTMLElement>("[role=radio][aria-label=\"purple\"]")!.click()
  click("Next")
  fill("#board-collection-interval", "1441")
  expect(button("Create").disabled).toBe(true)
  expect(dialog.querySelector("[role=alert]")).toBeTruthy()
  fill("#board-collection-interval", "15")
  click("Create")
  await vi.waitFor(() => expect(close).toHaveBeenCalledTimes(1))
  expect(created).toHaveBeenCalledWith("new")
  expect(create).toHaveBeenCalledWith({ name: "Inbox", color: "purple", layer: "next", autoCollection: { enabled: true, intervalMs: 900_000 } })
})

it("returns from removal to the unsaved draft and can save with collection off", async () => {
  const { click, close, dialog, fill } = await mount("edit")
  fill("#board-name", "Revised")
  fill("#board-collection-interval", "")
  dialog.querySelector<HTMLElement>("[role=switch]")!.click()
  flush()
  click("Delete board")
  click("Cancel")
  expect(remove).not.toHaveBeenCalled()
  expect(close).not.toHaveBeenCalled()
  expect(dialog.querySelector("#board-collection-interval")).toBeNull()
  click("Save")
  await vi.waitFor(() => expect(update).toHaveBeenCalledWith({ boardId: "work", name: "Revised", color: "blue", layer: "now", autoCollection: { enabled: false, intervalMs: 600_000 } }))
})

it("defaults to moving widgets and waits for explicit confirmation", async () => {
  const { click, close, deleted, setBoards } = await mount("edit")
  click("Delete board")
  setBoards([{ ...boards[1]!, id: "new", name: "New" }, ...boards])
  flush()
  click("Move and delete")
  expect(remove).not.toHaveBeenCalled()
  click("Confirm delete")
  await vi.waitFor(() => expect(close).toHaveBeenCalledTimes(1))
  expect(remove).toHaveBeenCalledWith({ boardId: "work", targetBoardId: "home" })
  expect(deleted).toHaveBeenCalledWith("home")
})

it("deletes contents only after the user chooses and confirms that option", async () => {
  const { click, close, deleted, dialog } = await mount("edit")
  click("Delete board")
  dialog.querySelector<HTMLElement>("[role=radio][aria-label=\"Delete all contents\"]")!.click()
  flush()
  click("Delete board")
  expect(remove).not.toHaveBeenCalled()
  click("Confirm delete")
  await vi.waitFor(() => expect(close).toHaveBeenCalledTimes(1))
  expect(remove).toHaveBeenCalledWith({ boardId: "work", deleteLiveCards: true })
  expect(deleted).toHaveBeenCalledWith("home")
})

it("blocks a missing transfer target and protects the last board", async () => {
  const { button, click, setBoards } = await mount("edit")
  click("Delete board")
  setBoards(boards.slice(0, 1))
  flush()
  expect(button("Move and delete").disabled).toBe(true)
  click("Cancel")
  expect(button("Delete board").disabled).toBe(true)
})

it("keeps edits on a failed save and retries with the same draft", async () => {
  const { click, close, dialog, fill } = await mount("edit")
  update.mockRejectedValueOnce(new Error("Board unavailable"))
  fill("#board-name", "Research")
  click("Save")
  await vi.waitFor(() => expect(dialog.querySelector("[role=alert]")?.textContent).toBe("Board unavailable"))
  expect(close).not.toHaveBeenCalled()
  click("Save")
  await vi.waitFor(() => expect(close).toHaveBeenCalledTimes(1))
  expect(update).toHaveBeenLastCalledWith(expect.objectContaining({ name: "Research" }))
})

it("keeps the open draft when the application refreshes the board list", async () => {
  const { click, fill, setBoards } = await mount("edit")
  fill("#board-name", "Draft")
  setBoards(boards.map(board => ({ ...board })))
  flush()
  click("Save")
  await vi.waitFor(() => expect(update).toHaveBeenCalledWith(expect.objectContaining({ boardId: "work", name: "Draft" })))
})
