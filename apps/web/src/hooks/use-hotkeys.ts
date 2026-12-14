import type { HotkeyCallback, HotkeyChord, HotkeyChordOptions } from "@tanstack/hotkeys"
import type { Accessor } from "solid-js"
import { getHotkeyManager } from "@tanstack/hotkeys"
import { createEffect } from "solid-js"

export function useHotkey(hotkey: Accessor<HotkeyChord | null>, callback: HotkeyCallback, options: HotkeyChordOptions = {}) {
  useHotkeys(() => {
    const chord = hotkey()
    return chord ? [{ hotkey: chord, callback, options }] : []
  })
}
export function useHotkeys(hotkeys: Accessor<Array<{
  hotkey: HotkeyChord
  callback: HotkeyCallback
  options?: HotkeyChordOptions
}>>, common: HotkeyChordOptions = {}) {
  createEffect(() => hotkeys().map(item => ({ ...item, options: { ...common, ...item.options } })), (items) => {
    // A dialog's ref is initially null. Registering then would bind to document
    // and briefly collide with the page's shortcuts before the ref commits.
    const handles = items.filter(item => item.options.target !== null).map(item => getHotkeyManager().register(item.hotkey, item.callback, item.options))
    return () => handles.forEach(handle => handle.unregister())
  })
}
