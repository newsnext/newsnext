import type { HotkeyChord } from "@tanstack/hotkeys"
import { matchesKeyboardEvent, parseHotkey } from "@tanstack/hotkeys"

export function createLayerShortcutHandlers(shortcut: HotkeyChord | null, toggle: () => void, isBlocked: (event: KeyboardEvent, ignoreInputs: boolean) => boolean) {
  const parsed = shortcut ? parseHotkey(shortcut) : undefined
  const hotkey = Array.isArray(parsed) ? parsed[0] : parsed
  const ignoreInputs = hotkey ? !hotkey.ctrl && !hotkey.meta && hotkey.key !== "Escape" : true
  const consumedKeys = new Set<string>()
  return {
    keydown(event: KeyboardEvent): void {
      if (event.isComposing || event.keyCode === 229)
        return
      if (!hotkey || !matchesKeyboardEvent(event, hotkey) || isBlocked(event, ignoreInputs))
        return
      event.preventDefault()
      event.stopImmediatePropagation()
      consumedKeys.add(event.code || event.key)
      if (!event.repeat)
        toggle()
    },
    keyup(event: KeyboardEvent): void {
      if (!consumedKeys.delete(event.code || event.key))
        return
      event.preventDefault()
      event.stopImmediatePropagation()
    },
    reset(): void {
      consumedKeys.clear()
    },
  }
}
