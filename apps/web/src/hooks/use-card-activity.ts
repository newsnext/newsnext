import type { Accessor } from "solid-js"
import type { UseInViewOptions } from "./use-in-view"
import { createMemo } from "solid-js"
import { useDocumentVisible } from "./use-document-visible"
import { useInView } from "./use-in-view"

export function useCardActivity(slot: { current: Element | null }, enabled: Accessor<boolean>, options: UseInViewOptions & { eager?: boolean } = {}) {
  const visibility = useInView(slot, options)
  const documentVisible = useDocumentVisible()
  const active = createMemo(() => enabled() && documentVisible() && (options.eager || visibility.visible))
  return { active, visibility }
}
