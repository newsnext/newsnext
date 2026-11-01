import type { Accessor } from "solid-js"
import { createSignal } from "solid-js"

interface AsyncActionState {
  error: string | undefined
  isPending: boolean
  resetError: () => void
  run: (operation: () => Promise<void>, fallbackError?: string) => Promise<boolean>
}
function getErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback
}
export function useAsyncAction(defaultError: Accessor<string>): AsyncActionState {
  const [isPending, setIsPending] = createSignal(false)
  const [error, setError] = createSignal<string>()
  const pendingRef = { current: false }
  const resetError = () => setError(undefined)
  const run = async (operation: () => Promise<void>, fallbackError = defaultError()): Promise<boolean> => {
    if (pendingRef.current) {
      return false
    }
    pendingRef.current = true
    setIsPending(true)
    setError(undefined)
    try {
      await operation()
      return true
    } catch (cause) {
      setError(getErrorMessage(cause, fallbackError))
      return false
    } finally {
      pendingRef.current = false
      setIsPending(false)
    }
  }
  return {
    get error() {
      return error()
    },
    get isPending() {
      return isPending()
    },
    resetError,
    run,
  }
}
