import type { HotkeyChord } from "@tanstack/hotkeys"
import { describe, expect, it, vi } from "bun:test"
import { createLayerShortcutHandlers } from "./layer-shortcut"

function keyboardEvent(key: string, init: Partial<KeyboardEvent> = {}): KeyboardEvent {
  return {
    key,
    code: "",
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    isComposing: false,
    keyCode: 0,
    repeat: false,
    preventDefault: vi.fn(),
    stopImmediatePropagation: vi.fn(),
    ...init,
  } as unknown as KeyboardEvent
}

describe("createLayerShortcutHandlers", () => {
  it("gives configured Space priority over local preview and control handlers", () => {
    const toggle = vi.fn()
    const handlers = createLayerShortcutHandlers("Space", toggle, () => false)
    const event = keyboardEvent(" ", { code: "Space" })

    handlers.keydown(event)

    expect(toggle).toHaveBeenCalledOnce()
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(event.stopImmediatePropagation).toHaveBeenCalledOnce()
  })

  it("leaves Space available when the configured shortcut is Alt+N", () => {
    const toggle = vi.fn()
    const handlers = createLayerShortcutHandlers("Alt+N", toggle, () => false)
    const space = keyboardEvent(" ", { code: "Space" })
    const altN = keyboardEvent("n", { code: "KeyN", altKey: true })

    handlers.keydown(space)
    expect(space.preventDefault).not.toHaveBeenCalled()
    expect(space.stopImmediatePropagation).not.toHaveBeenCalled()
    expect(toggle).not.toHaveBeenCalled()

    handlers.keydown(altN)
    expect(altN.preventDefault).toHaveBeenCalledOnce()
    expect(altN.stopImmediatePropagation).toHaveBeenCalledOnce()
    expect(toggle).toHaveBeenCalledOnce()
  })

  it("consumes held-key repeats without switching layers repeatedly", () => {
    const toggle = vi.fn()
    const handlers = createLayerShortcutHandlers("Space", toggle, () => false)
    handlers.keydown(keyboardEvent(" ", { code: "Space" }))
    const repeat = keyboardEvent(" ", { code: "Space", repeat: true })

    handlers.keydown(repeat)

    expect(toggle).toHaveBeenCalledOnce()
    expect(repeat.preventDefault).toHaveBeenCalledOnce()
    expect(repeat.stopImmediatePropagation).toHaveBeenCalledOnce()
  })

  it("consumes the corresponding keyup once even after modifiers are released", () => {
    const handlers = createLayerShortcutHandlers("Alt+N", vi.fn(), () => false)
    handlers.keydown(keyboardEvent("n", { code: "KeyN", altKey: true }))
    const unrelated = keyboardEvent("x", { code: "KeyX" })
    const release = keyboardEvent("n", { code: "KeyN" })
    const secondRelease = keyboardEvent("n", { code: "KeyN" })

    handlers.keyup(unrelated)
    handlers.keyup(release)
    handlers.keyup(secondRelease)

    expect(unrelated.preventDefault).not.toHaveBeenCalled()
    expect(release.preventDefault).toHaveBeenCalledOnce()
    expect(release.stopImmediatePropagation).toHaveBeenCalledOnce()
    expect(secondRelease.preventDefault).not.toHaveBeenCalled()
  })

  it.each([{ isComposing: true }, { keyCode: 229 }])("preserves IME events with %j", (init) => {
    const toggle = vi.fn()
    const handlers = createLayerShortcutHandlers("Space", toggle, () => false)
    const event = keyboardEvent(" ", { code: "Space", ...init })

    handlers.keydown(event)

    expect(toggle).not.toHaveBeenCalled()
    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(event.stopImmediatePropagation).not.toHaveBeenCalled()
  })

  it("allows input and shortcut-recording guards to reject a matching chord", () => {
    const toggle = vi.fn()
    const isBlocked = vi.fn(() => true)
    const handlers = createLayerShortcutHandlers("Space", toggle, isBlocked)
    const event = keyboardEvent(" ", { code: "Space" })
    const release = keyboardEvent(" ", { code: "Space" })

    handlers.keydown(event)
    handlers.keyup(release)

    expect(isBlocked).toHaveBeenCalledWith(event, true)
    expect(toggle).not.toHaveBeenCalled()
    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(release.preventDefault).not.toHaveBeenCalled()
  })

  it.each([
    { shortcut: "Space", key: " ", init: {}, ignoreInputs: true },
    { shortcut: "Alt+N", key: "n", init: { altKey: true }, ignoreInputs: true },
    { shortcut: "Control+N", key: "n", init: { ctrlKey: true }, ignoreInputs: false },
    { shortcut: "Meta+N", key: "n", init: { metaKey: true }, ignoreInputs: false },
    { shortcut: "Escape", key: "Escape", init: {}, ignoreInputs: false },
  ] satisfies { shortcut: HotkeyChord, key: string, init: Partial<KeyboardEvent>, ignoreInputs: boolean }[])(
    "preserves TanStack input filtering for $shortcut",
    ({ shortcut, key, init, ignoreInputs }) => {
      const isBlocked = vi.fn(() => false)
      const handlers = createLayerShortcutHandlers(shortcut, vi.fn(), isBlocked)
      const event = keyboardEvent(key, init)

      handlers.keydown(event)

      expect(isBlocked).toHaveBeenCalledWith(event, ignoreInputs)
    },
  )

  it("forgets consumed keys when focus leaves the app", () => {
    const handlers = createLayerShortcutHandlers("Space", vi.fn(), () => false)
    handlers.keydown(keyboardEvent(" ", { code: "Space" }))

    handlers.reset()
    const release = keyboardEvent(" ", { code: "Space" })
    handlers.keyup(release)

    expect(release.preventDefault).not.toHaveBeenCalled()
    expect(release.stopImmediatePropagation).not.toHaveBeenCalled()
  })
})
