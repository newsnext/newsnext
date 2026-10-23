import { useCallback, useRef, useState } from "react"

interface AsyncActionState {
  error: string | undefined
  isPending: boolean
  resetError: () => void
  run: (operation: () => Promise<void>, fallbackError?: string) => Promise<boolean>
}

function getErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback
}

export function useAsyncAction(defaultError: string): AsyncActionState {
  const [isPending, setIsPending] = useState(false)
  const [error, setError] = useState<string>()
  const pendingRef = useRef(false)
  const resetError = useCallback(() => setError(undefined), [])

  const run = useCallback(async (
    operation: () => Promise<void>,
    fallbackError = defaultError,
  ): Promise<boolean> => {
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
  }, [defaultError])

  return { error, isPending, resetError, run }
}
