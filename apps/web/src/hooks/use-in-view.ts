import { inView } from "motion"
import { createEffect, createSignal, untrack } from "solid-js"

export interface UseInViewOptions {
  root?: {
    current: Element | null
  }
  margin?: Parameters<typeof inView>[2] extends infer T ? T extends {
    margin?: infer M
  } ? M : never : never
  amount?: "some" | "all" | number
  initial?: boolean
  once?: boolean | number
}
export function useInView(ref: {
  current: Element | null
}, options: UseInViewOptions = {}) {
  const initial = untrack(() => options.initial ?? false)
  const [isInView, setIsInView] = createSignal(initial)
  const hasEnteredRef = { current: initial }
  createEffect(() => [options.root, ref, options.margin, options.once, options.amount] as const, ([currentRoot, currentRef, currentMargin, currentOnce, currentAmount]) => {
    if (!currentRef.current || ((currentOnce ?? false) === true && hasEnteredRef.current)) {
      return
    }
    const onceDuration = typeof (currentOnce ?? false) === "number" && Number.isFinite(currentOnce ?? false)
      ? Math.max(0, Number(currentOnce ?? false))
      : 0
    let exitTimer: number | undefined
    const clearExitTimer = () => window.clearTimeout(exitTimer)
    const onEnter = () => {
      clearExitTimer()
      hasEnteredRef.current = true
      setIsInView(true)
      if ((currentOnce ?? false) === true) {
        return
      }
      // Returning cleanup from onEnter registers the exit handler; calling setIsInView(false) here would never fire on leave.
      return () => {
        clearExitTimer()
        if (onceDuration === 0) {
          setIsInView(false)
          return
        }
        exitTimer = window.setTimeout(setIsInView, onceDuration, false)
      }
    }
    const stop = inView(currentRef.current, onEnter, {
      root: currentRoot?.current ?? undefined,
      margin: currentMargin,
      amount: currentAmount,
    })
    return () => {
      clearExitTimer()
      stop()
    }
  })
  return isInView
}
