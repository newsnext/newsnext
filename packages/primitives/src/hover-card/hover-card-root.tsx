/*
 * Portions of this file are based on code from ariakit.
 * MIT Licensed, Copyright (c) Diego Haz.
 *
 * Credits to the Ariakit team:
 * https://github.com/ariakit/ariakit/blob/84e97943ad637a582c01c9b56d880cd95f595737/packages/ariakit/src/hovercard/hovercard.tsx
 */

import type { Accessor, ParentProps } from "solid-js"
import type { PopperRootOptions } from "../popper/index.tsx"
import type { Placement } from "../popper/utils.ts"
import type { HoverCardContextValue, HoverCardDataSet } from "./hover-card-context.tsx"
import { createPresence } from "@solid-primitives/presence"
import { isServer } from "@solidjs/web"
import {

  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  merge,
  omit,
  onCleanup,

} from "solid-js"
import { Popper } from "../popper/index.tsx"
import { createDisclosureState } from "../primitives/index.ts"
import { isPointInPolygon } from "../utils/index.ts"
import {
  HoverCardContext,

} from "./hover-card-context.tsx"
import { getHoverCardSafeArea } from "./utils.ts"

export interface HoverCardRootOptions
  extends Omit<
    PopperRootOptions,
    "anchorRef" | "contentRef" | "onCurrentPlacementChange"
  > {
  /** The controlled open state of the hovercard. */
  open?: boolean

  /**
   * The default open state when initially rendered.
   * Useful when you do not need to control the open state.
   */
  defaultOpen?: boolean

  /** Event handler called when the open state of the hovercard changes. */
  onOpenChange?: (isOpen: boolean) => void

  /** The duration from when the mouse enters the trigger until the hovercard opens. */
  openDelay?: number

  /** The duration from when the mouse leaves the trigger or content until the hovercard closes. */
  closeDelay?: number

  /** Whether to close the hovercard even if the user cursor is inside the safe area between the trigger and hovercard. */
  ignoreSafeArea?: boolean

  /**
   * Used to force mounting the hovercard (portal and content) when more control is needed.
   * Useful when controlling animation with SolidJS animation libraries.
   */
  forceMount?: boolean

  /**
   * A unique identifier for the component.
   * The id is used to generate id attributes for nested components.
   * If no id prop is provided, a generated id will be used.
   */
  id?: string
}

export interface HoverCardRootProps extends ParentProps<HoverCardRootOptions> {}

/**
 * A popover that allows sighted users to preview content available behind a link.
 */
export function HoverCardRoot(props: HoverCardRootProps) {
  const defaultId = `hovercard-${createUniqueId()}`

  const mergedProps = merge(
    {
      id: defaultId,
      openDelay: 700,
      closeDelay: 300,
    },
    props,
  )

  const others = omit(
    mergedProps,
    "id",
    "open",
    "defaultOpen",
    "onOpenChange",
    "openDelay",
    "closeDelay",
    "ignoreSafeArea",
    "forceMount",
  )

  let openTimeoutId: number | undefined
  let closeTimeoutId: number | undefined
  const [opening, setOpening] = createSignal(false)

  const [triggerRef, setTriggerRef] = createSignal<HTMLElement | undefined>(
    undefined,
    { ownedWrite: true },
  )
  const [contentRef, setContentRef] = createSignal<HTMLElement | undefined>(
    undefined,
    { ownedWrite: true },
  )

  const [currentPlacement, setCurrentPlacement] = createSignal<Placement>(
    () => others.placement!,
  )

  const disclosureState = createDisclosureState({
    open: () => mergedProps.open,
    defaultOpen: () => mergedProps.defaultOpen,
    onOpenChange: isOpen => mergedProps.onOpenChange?.(isOpen),
  })

  const { isMounted: contentPresent } = createPresence(
    () => mergedProps.forceMount || disclosureState.isOpen() || undefined,
    { transitionDuration: 0 },
  )

  const cancelOpening = () => {
    clearTimeout(openTimeoutId)
    openTimeoutId = undefined
    setOpening(false)
  }

  const cancelClosing = () => {
    clearTimeout(closeTimeoutId)
    closeTimeoutId = undefined
  }

  const close = () => {
    cancelOpening()
    cancelClosing()
    disclosureState.close()
  }

  const openWithDelay = () => {
    if (isServer || openTimeoutId !== undefined) {
      return
    }

    setOpening(true)
    openTimeoutId = window.setTimeout(() => {
      openTimeoutId = undefined
      setOpening(false)
      disclosureState.open()
    }, mergedProps.openDelay)
  }

  const closeWithDelay = () => {
    if (isServer || closeTimeoutId !== undefined) {
      return
    }

    cancelOpening()
    closeTimeoutId = window.setTimeout(() => {
      closeTimeoutId = undefined
      close()
    }, mergedProps.closeDelay)
  }

  const isTargetOnHoverCard = (target: Node | null) => {
    return (
      (triggerRef()?.contains(target) ?? false)
      || (contentRef()?.contains(target) ?? false)
    )
  }

  const getPolygonSafeArea = (placement: Placement) => {
    const triggerEl = triggerRef()
    const contentEl = contentRef()

    if (!triggerEl || !contentEl) {
      return
    }

    return getHoverCardSafeArea(placement, triggerEl, contentEl)
  }

  const onHoverOutside = (event: PointerEvent) => {
    const target = event.target as Node | null

    // Don't close if the mouse is moving through valid hovercard element.
    if (isTargetOnHoverCard(target)) {
      cancelClosing()
      return
    }

    if (!mergedProps.ignoreSafeArea) {
      // Virtual triggers do not receive pointer events. Keep their full bounds
      // safe while the pointer travels toward a flipped or shifted preview.
      const triggerRect = triggerRef()?.getBoundingClientRect()
      if (triggerRect
        && event.clientX >= triggerRect.left && event.clientX <= triggerRect.right
        && event.clientY >= triggerRect.top && event.clientY <= triggerRect.bottom) {
        cancelClosing()
        return
      }
      const polygon = getPolygonSafeArea(currentPlacement())

      // Don't close if the current's event mouse position is inside the polygon safe area.
      if (
        polygon
        && isPointInPolygon([event.clientX, event.clientY], polygon)
      ) {
        cancelClosing()
        return
      }
    }

    closeWithDelay()
  }

  createEffect(
    () => [disclosureState.isOpen(), opening(), triggerRef()?.ownerDocument] as const,
    ([isOpen, isOpening, ownerDocument]) => {
      if (!ownerDocument || (!isOpen && !isOpening)) return

      if (isOpen)
        ownerDocument.addEventListener("pointermove", onHoverOutside, true)
      const dismissWhenHidden = () => {
        if (ownerDocument.hidden)
          close()
      }
      ownerDocument.documentElement.addEventListener("pointerleave", close)
      ownerDocument.defaultView?.addEventListener("blur", close)
      ownerDocument.addEventListener("visibilitychange", dismissWhenHidden)
      return () => {
        ownerDocument.removeEventListener("pointermove", onHoverOutside, true)
        ownerDocument.documentElement.removeEventListener("pointerleave", close)
        ownerDocument.defaultView?.removeEventListener("blur", close)
        ownerDocument.removeEventListener("visibilitychange", dismissWhenHidden)
      }
    },
  )

  // cleanup all timeout on unmount.
  onCleanup(() => {
    cancelOpening()
    cancelClosing()
  })

  const dataset: Accessor<HoverCardDataSet> = createMemo(() => ({
    "data-expanded": disclosureState.isOpen() ? "" : undefined,
    "data-closed": !disclosureState.isOpen() ? "" : undefined,
  }))

  const context: HoverCardContextValue = {
    dataset,
    isOpen: disclosureState.isOpen,
    contentPresent,
    openWithDelay,
    closeWithDelay,
    cancelOpening,
    cancelClosing,
    close,
    isTargetOnHoverCard,
    setTriggerRef,
    setContentRef,
  }

  return (
    <HoverCardContext value={context}>
      <Popper
        anchorRef={triggerRef}
        contentRef={contentRef}
        onCurrentPlacementChange={setCurrentPlacement}
        {...others}
      />
    </HoverCardContext>
  )
}
