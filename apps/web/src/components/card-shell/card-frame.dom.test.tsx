/** @jest-environment happy-dom */
import { render } from "@solidjs/web"
import { createSignal, flush } from "solid-js"
import { expect, it, vi } from "bun:test"
import { CardFrame } from "./card-frame"

it("keeps both faces after the first flip and gives only the visible face the drag handle", () => {
  const root = document.createElement("div")
  const handle = vi.fn()
  const [sortable, setSortable] = createSignal(true)
  const dispose = render(() => (
    <CardFrame
      color="blue"
      previewColor="red"
      dragHandleRef={sortable() ? handle : undefined}
      front={face => <button data-front data-handle={face.dragHandleRef === handle || undefined} onClick={face.flip}>Details</button>}
      back={face => (
        <>
          <input disabled={!face.active} />
          <button data-back data-handle={face.dragHandleRef === handle || undefined} onClick={face.flip}>Return</button>
        </>
      )}
    />
  ), root)
  try {
    flush()
    const front = root.querySelector<HTMLButtonElement>("[data-front]")!
    expect(root.querySelector("input")).toBeNull()
    expect(root.querySelector("[data-handle]")).toBe(front)
    front.click()
    flush()
    const input = root.querySelector("input")!
    const back = root.querySelector<HTMLButtonElement>("[data-back]")!
    expect(input.disabled).toBe(false)
    expect(root.querySelectorAll("[data-handle]")).toHaveLength(1)
    expect(root.querySelector("[data-handle]")).toBe(back)
    expect(back.closest(".red")).not.toBeNull()
    input.value = "Draft"
    back.click()
    flush()
    expect(input.disabled).toBe(true)
    expect(root.querySelector("[data-handle]")).toBe(front)
    expect(front.closest(".blue")).not.toBeNull()
    setSortable(false)
    front.click()
    flush()
    expect(root.querySelector("input")).toBe(input)
    expect(input.value).toBe("Draft")
    expect(root.querySelector("[data-handle]")).toBeNull()
  } finally {
    dispose()
  }
})
