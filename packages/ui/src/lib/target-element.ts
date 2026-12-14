export type BasicTarget<T extends Element | Window | Document = Element> = T | null | undefined | (() => T | null | undefined) | {
  current: T | null | undefined
}
export function getTargetElement<T extends Element | Window | Document>(target: BasicTarget<T>, fallback?: T): T | undefined {
  if (typeof target === "function")
    return target() ?? fallback
  if (target && "current" in target)
    return target.current ?? fallback
  return target ?? fallback
}
