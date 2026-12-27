import { widget } from "./lit.js"

/** A preference belongs to the current placement. Unsaved previews stay local. */
export function persisted(host, key, initial, accept = value => typeof value === typeof initial) {
  let value = initial
  let revision = 0
  let attached = false
  let dirty = false
  let writing = false
  let failed
  function status(operation, error) {
    if (!error && failed !== operation) return
    failed = error ? operation : undefined
    host.reportStatus(error ? error.message : null)
  }
  const show = (next) => {
    if (Object.is(value, next)) return
    value = next
    host.requestUpdate()
  }

  async function read() {
    if (!attached || dirty || writing) return
    const token = ++revision
    try {
      const saved = await widget.storage.get(key)
      if (token !== revision) return
      status("read")
      show(saved !== null && accept(saved) ? saved : initial)
    } catch (error) {
      if (token === revision) status("read", error)
    }
  }

  // Serialize updates for a key. A slow reply must never undo a newer edit.
  async function flush() {
    if (writing) return
    writing = true
    while (dirty) {
      dirty = false
      try {
        await widget.storage.set(key, value)
        if (attached) status("write")
      } catch (error) {
        if (attached && !dirty) status("write", error)
      }
    }
    writing = false
    // Storage events can arrive before the write reply, including from other tabs.
    if (attached) await read()
  }

  function changed(event) {
    if (event.detail.includes(key)) void read()
  }

  host.addController({
    hostUpdated() {
      if (attached || !host.frame.liveWidgetId) return
      attached = true
      host.addEventListener("storagechange", changed)
      void read()
    },
    hostDisconnected() {
      host.removeEventListener("storagechange", changed)
      attached = dirty = false
      revision++
    },
  })

  return {
    get value() {
      return value
    },
    set value(next) {
      if (Object.is(value, next) || !accept(next)) return
      revision++
      show(next)
      if (!attached) return
      dirty = true
      void flush()
    },
  }
}
