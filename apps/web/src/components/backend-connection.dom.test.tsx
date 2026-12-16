/** @jest-environment happy-dom */
import { expect, it, vi } from "bun:test"
import { flush } from "solid-js"
import { renderBackendConnection } from "./backend-connection"

it("submits the edited service address instead of the initial value", async () => {
  const connect = vi.fn(async () => {})
  const root = document.createElement("div")
  root.id = "root"
  document.body.append(root)
  const dispose = renderBackendConnection({ initialAddress: "http://localhost:7332", connect })
  try {
    flush()
    const input = root.querySelector("input")!
    expect(input.defaultValue).toBe("http://localhost:7332")
    expect(input.disabled).toBe(false)
    expect(input.readOnly).toBe(false)
    input.focus()
    async function edit(value: string, data: string | null) {
      input.value = value
      input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: data ? "insertText" : "deleteContentBackward", data }))
      await Promise.resolve()
      expect(input.value).toBe(value)
      flush()
      expect(input.value).toBe(value)
    }
    const prefix = "http://localhost:"
    while (input.value.length > prefix.length)
      await edit(input.value.slice(0, -1), null)
    for (const digit of "2333")
      await edit(input.value + digit, digit)
    root.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
    await vi.waitFor(() => expect(connect).toHaveBeenCalledExactlyOnceWith("http://localhost:2333"))
  } finally {
    dispose()
    root.remove()
  }
})
