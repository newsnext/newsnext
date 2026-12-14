import type { JSX } from "@solidjs/web"
import { render } from "@solidjs/web"

const registryKey = Symbol.for("newsnext.solid-roots")
type Host = typeof globalThis & {
  [registryKey]?: WeakMap<HTMLElement, () => void>
}
export function renderPersistentSolidRoot(container: HTMLElement, view: () => JSX.Element): () => void {
  const host = globalThis as Host
  const roots = host[registryKey] ??= new WeakMap()
  roots.get(container)?.()
  const dispose = render(view, container)
  roots.set(container, dispose)
  return dispose
}
