/*
 * Portions of this file are based on code from radix-ui-primitives.
 * MIT Licensed, Copyright (c) 2022 WorkOS.
 *
 * Credits to the Radix UI team:
 * https://github.com/radix-ui/primitives/blob/81b25f4b40c54f72aeb106ca0e64e1e09655153e/packages/react/dismissable-layer/src/DismissableLayer.tsx
 *
 * Portions of this file are based on code from zag.
 * MIT Licensed, Copyright (c) 2021 Chakra UI.
 *
 * Credits to the Chakra UI team:
 * https://github.com/chakra-ui/zag/blob/d1dbf9e240803c9e3ed81ebef363739be4273de0/packages/utilities/dismissable/src/dismissable-layer.ts
 */

import type { FocusOutsideEvent, InteractOutsideEvent, PointerDownOutsideEvent } from "@solid-primitives/interaction"
import type { ValidComponent } from "@solidjs/web"
import type { Accessor, Ref } from "solid-js"
import type { ElementOf, PolymorphicProps } from "../polymorphic/index.tsx"
import type { DismissableLayerContextValue } from "./dismissable-layer-context.tsx"
import {

  interactOutside,

} from "@solid-primitives/interaction"
import { createShortcut } from "@solid-primitives/keyboard"
import {

  createEffect,
  createMemo,
  createSignal,
  omit,

  untrack,
} from "solid-js"
import {
  DismissableLayerContext,

  useOptionalDismissableLayerContext,
} from "./dismissable-layer-context.tsx"
import { layerStack } from "./layer-stack.tsx"

export interface DismissableLayerOptions {
  /**
   * When `true`, hover/focus/click interactions will be disabled on elements outside
   * the layer. Users will need to click twice on outside elements to
   * interact with them: once to close the layer, and again to trigger the element.
   */
  disableOutsidePointerEvents?: boolean

  /** A list of elements that should not dismiss the layer when interacted with. */
  excludedElements?: Array<Accessor<HTMLElement | undefined>>

  /**
   * Event handler called when the escape key is down.
   * Can be prevented.
   */
  onEscapeKeyDown?: (event: KeyboardEvent) => void

  /**
   * Event handler called when a `pointerdown` event happens outside the layer.
   * Can be prevented.
   */
  onPointerDownOutside?: (event: PointerDownOutsideEvent) => void

  /**
   * Event handler called when the focus moves outside the layer.
   * Can be prevented.
   */
  onFocusOutside?: (event: FocusOutsideEvent) => void

  /**
   * Event handler called when an interaction happens outside the layer.
   * Specifically, when a `pointerdown` event happens outside or focus moves outside of it.
   * Can be prevented.
   */
  onInteractOutside?: (event: InteractOutsideEvent) => void

  /** Handler called when the layer should be dismissed. */
  onDismiss?: () => void

  /** Whether to ignore the "top most layer" check on interact outside. */
  bypassTopMostLayerCheck?: boolean
}

export interface DismissableLayerCommonProps<
  T extends HTMLElement = HTMLElement,
> {
  ref: Ref<T>
}

export interface DismissableLayerRenderProps
  extends DismissableLayerCommonProps {}

export type DismissableLayerProps<
  T extends ValidComponent | HTMLElement = HTMLElement,
> = DismissableLayerOptions
  & Partial<DismissableLayerCommonProps<ElementOf<T>>>

export function DismissableLayer<T extends ValidComponent = "div">(
  props: PolymorphicProps<T, DismissableLayerProps<T>>,
) {
  const [ref, setRef] = createSignal<HTMLElement | undefined>(undefined, {
    ownedWrite: true,
  })

  const parentContext = useOptionalDismissableLayerContext()
  const others = omit(
    props as DismissableLayerProps,
    "ref",
    "disableOutsidePointerEvents",
    "excludedElements",
    "onEscapeKeyDown",
    "onPointerDownOutside",
    "onFocusOutside",
    "onInteractOutside",
    "onDismiss",
    "bypassTopMostLayerCheck",
  )
  const isPointerBlocking = createMemo(() => props.disableOutsidePointerEvents)
  const nestedLayers = new Set<Element>([])

  const registerNestedLayer = (element: Element) => {
    nestedLayers.add(element)

    const parentUnregister = parentContext?.registerNestedLayer(element)

    return () => {
      nestedLayers.delete(element)
      parentUnregister?.()
    }
  }

  const shouldExcludeElement = (element: Element) => {
    return untrack(() => {
      if (!ref()) {
        return false
      }

      return (
        props.excludedElements?.some(node => node()?.contains(element))
        || [...nestedLayers].some(layer => layer.contains(element))
      )
    })
  }

  const onPointerDownOutside = (e: PointerDownOutsideEvent) => {
    untrack(() => {
      if (!ref() || layerStack.isBelowPointerBlockingLayer(ref()!)) {
        return
      }

      if (
        !props.bypassTopMostLayerCheck
        && !layerStack.isTopMostLayer(ref()!)
      ) {
        return
      }

      props.onPointerDownOutside?.(e)
      props.onInteractOutside?.(e)

      if (!e.defaultPrevented) {
        props.onDismiss?.()
      }
    })
  }

  const onFocusOutside = (e: FocusOutsideEvent) => {
    untrack(() => {
      if (!ref() || props["data-closed"] !== undefined)
        return
      props.onFocusOutside?.(e)
      props.onInteractOutside?.(e)

      if (!e.defaultPrevented) {
        props.onDismiss?.()
      }
    })
  }

  const interactOutsideRef = interactOutside({
    shouldExcludeElement,
    onPointerDownOutside,
    onFocusOutside,
  })
  createShortcut(
    ["Escape"],
    (e) => {
      untrack(() => {
        if (!e || !ref() || !layerStack.isTopMostLayer(ref()!)) {
          return
        }

        props.onEscapeKeyDown?.(e)

        if (!e.defaultPrevented && props.onDismiss) {
          e.preventDefault()
          props.onDismiss()
        }
      })
    },
    { preventDefault: false },
  )

  createEffect(() => [ref(), props.onDismiss, props["data-closed"] === void 0] as const, ([node, dismiss, active]) => {
    if (!node || !active) return
    layerStack.addLayer({
      node,
      isPointerBlocking: untrack(isPointerBlocking),
      dismiss,
    })
    const unregisterFromParentLayer = parentContext?.registerNestedLayer(node)
    layerStack.assignPointerEventToLayers()
    layerStack.disableBodyPointerEvents(node)
    return () => {
      layerStack.removeLayer(node)
      unregisterFromParentLayer?.()
      layerStack.assignPointerEventToLayers()
      layerStack.restoreBodyPointerEvents(node)
    }
  })

  createEffect(
    () => ({ ref: ref(), disabled: isPointerBlocking() }),
    ({ ref, disabled: disableOutsidePointerEvents }) => {
      if (!ref) return

      const layer = layerStack.find(ref)

      if (layer && layer.isPointerBlocking !== disableOutsidePointerEvents) {
        // Keep layer in sync with the prop.
        layer.isPointerBlocking = disableOutsidePointerEvents

        // Update layers pointer-events since this layer "isPointerBlocking" has changed.
        layerStack.assignPointerEventToLayers()
      }

      if (disableOutsidePointerEvents) {
        layerStack.disableBodyPointerEvents(ref)
      }

      return () => {
        layerStack.restoreBodyPointerEvents(ref)
      }
    },
    { defer: true },
  )

  const context: DismissableLayerContextValue = {
    registerNestedLayer,
  }

  // Keep refs on the native node: polymorphic spreads previously broke layer registration.
  return (
    <DismissableLayerContext value={context}>
      <div
        ref={[
          setRef,
          interactOutsideRef as (el: HTMLElement) => void,
          props.ref,
        ]}
        {...(others as any)}
      >
        {(others as any).children}
      </div>
    </DismissableLayerContext>
  )
}
