import { createContext, useContext } from "solid-js"

export interface ScrollProgressContextValue {
  rootScrollContainer: HTMLElement | null
  rootScrollContainerRef: {
    current: HTMLElement | null
  }
}
export const ScrollProgressContext = createContext<ScrollProgressContextValue | null>(null)
export function useScrollProgressContext(): ScrollProgressContextValue {
  const context = useContext(ScrollProgressContext)
  if (!context) {
    throw new Error("useScrollProgressContext must be used within ScrollProgressContext")
  }
  return context
}
