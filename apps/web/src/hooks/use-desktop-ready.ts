import type { Accessor } from "solid-js"
import { createEffect } from "solid-js"
import { isDesktopStarting, notifyDesktopRendered } from "@/lib/desktop/index"
/** Report the committed first screen without relying on hidden-window frames. */
export function useDesktopReady(ready: Accessor<boolean>): void {
  createEffect(() => [ready()] as const, ([currentReady]) => {
    if (!currentReady || !isDesktopStarting())
      return
    let canceled = false
    const notify = async (): Promise<void> => {
      const root = document.getElementById("root")
      if (!root?.childElementCount)
        throw new Error("The NewsNext page is empty")
      root.getBoundingClientRect()
      await document.fonts.ready
      if (canceled)
        return
      root.getBoundingClientRect()
      await notifyDesktopRendered()
    }
    void notify().catch(error => notifyDesktopRendered(String(error)).catch(console.error))
    return () => {
      canceled = true
    }
  })
}
