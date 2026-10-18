import type { Hotkey } from "@tanstack/react-hotkeys"
import { matchesKeyboardEvent, parseHotkey } from "@tanstack/react-hotkeys"

export function createLayerShortcutHandlers(
  shortcut: Hotkey,
  toggle: () => void,
  isBlocked: (event: KeyboardEvent, ignoreInputs: boolean) => boolean,
) {
  const hotkey = parseHotkey(shortcut)
  const ignoreInputs = !hotkey.ctrl && !hotkey.meta && hotkey.key !== "Escape"
  const consumedKeys = new Set<string>()
  return {
    keydown(event: KeyboardEvent): void {
      if (event.isComposing || event.keyCode === 229) return
      if (!matchesKeyboardEvent(event, hotkey) || isBlocked(event, ignoreInputs)) return
      event.preventDefault()
      event.stopImmediatePropagation()
      consumedKeys.add(event.code || event.key)
      if (!event.repeat) toggle()
    },
    keyup(event: KeyboardEvent): void {
      if (!consumedKeys.delete(event.code || event.key)) return
      event.preventDefault()
      event.stopImmediatePropagation()
    },
    reset(): void {
      consumedKeys.clear()
    },
  }
}
