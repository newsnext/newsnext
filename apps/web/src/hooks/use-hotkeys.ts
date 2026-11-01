import type { HotkeyCallback, HotkeyChord, HotkeyChordOptions, HotkeyChordRecorderOptions } from "@tanstack/hotkeys"
import type { Accessor } from "solid-js"
import { getHotkeyManager, HotkeyRecorder } from "@tanstack/hotkeys"
import { createEffect, createStore, onSettled } from "solid-js"

export function useHotkey(hotkey: Accessor<HotkeyChord | null>, callback: HotkeyCallback, options: HotkeyChordOptions = {}) {
  createEffect(() => ({ hotkey: hotkey(), ...options }), ({ hotkey, ...settings }) => {
    if (!hotkey || settings.target === null)
      return
    const handle = getHotkeyManager().register(hotkey, callback, settings)
    return () => handle.unregister()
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
export function useHotkeyRecorder(options: HotkeyChordRecorderOptions) {
  const recorder = new HotkeyRecorder(() => options)
  const [state, setState] = createStore({ isRecording: recorder.store.state.isRecording })
  onSettled(() => {
    const stop = recorder.store.subscribe(value => setState((d) => {
      d.isRecording = value.isRecording
    }))
    return () => {
      stop.unsubscribe()
      recorder.destroy()
    }
  })
  return { get isRecording() {
    return state.isRecording
  }, startRecording: () => recorder.start(), cancelRecording: () => recorder.cancel() }
}
