import type { BasicTarget } from "../lib/target-element"
import { onSettled } from "solid-js"
import { getTargetElement } from "../lib/target-element"

export function useClickAway<T extends Event = Event>(onClickAway: (event: T) => void, target: BasicTarget | BasicTarget[], eventName: keyof DocumentEventMap | (keyof DocumentEventMap)[] = "click") {
  onSettled(() => {
    const listener = (event: Event) => {
      const elements = (Array.isArray(target) ? target : [target]).map(t => getTargetElement(t))
      if (event.target instanceof Node && elements.some(element => element?.contains(event.target as Node)))
        return
      onClickAway(event as T)
    }
    const names = Array.isArray(eventName) ? eventName : [eventName]
    names.forEach(name => document.addEventListener(name, listener))
    return () => names.forEach(name => document.removeEventListener(name, listener))
  })
}
