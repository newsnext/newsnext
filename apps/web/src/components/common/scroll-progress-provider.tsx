import type { ParentProps } from "solid-js"
import { ScrollProgressContext } from "@newsnext/ui/components/scroll-progress-context"

interface ScrollProgressProviderProps {
  rootScrollContainer: HTMLElement | null
  rootScrollContainerRef: {
    current: HTMLElement | null
  }
}
export function ScrollProgressProvider(props: ParentProps<ScrollProgressProviderProps>) {
  const contextValue = { get rootScrollContainer() {
    return props.rootScrollContainer
  }, get rootScrollContainerRef() {
    return props.rootScrollContainerRef
  } }
  return (
    <ScrollProgressContext value={contextValue}>
      {props.children}
    </ScrollProgressContext>
  )
}
