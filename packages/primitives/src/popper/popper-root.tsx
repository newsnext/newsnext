/*
 * Portions of this file are based on code from ariakit.
 * MIT Licensed, Copyright (c) Diego Haz.
 *
 * Credits to the Ariakit team:
 * https://github.com/ariakit/ariakit/blob/232bc79018ec20967fec1e097a9474aba3bb5be7/packages/ariakit/src/popover/popover-state.ts
 */

import type { Middleware } from "@floating-ui/dom"
import type { Accessor, ParentProps } from "solid-js"
import type { PopperContextValue } from "./popper-context.tsx"

import type { AnchorRect, BasePlacement, Placement } from "./utils.ts"
import {
  arrow,
  autoUpdate,
  computePosition,
  flip,
  hide,

  offset,
  platform,
  shift,
  size,
} from "@floating-ui/dom"
import {

  createEffect,
  createSignal,
  merge,

  untrack,
} from "solid-js"
import { useLocale } from "../i18n/index.tsx"
import { PopperContext } from "./popper-context.tsx"
import {

  getAnchorElement,
  getTransformOrigin,
  isValidPlacement,

} from "./utils.ts"

export interface PopperRootOptions {
  /** A ref for the anchor element. */
  anchorRef: Accessor<HTMLElement | undefined>

  /** A ref for the content element. */
  contentRef: Accessor<HTMLElement | undefined>

  /**
   * Function that returns the anchor element's DOMRect. If this is explicitly
   * passed, it will override the anchor `getBoundingClientRect` method.
   */
  getAnchorRect?: (anchor?: HTMLElement) => AnchorRect | undefined

  /**
   * Event handler called when the popper placement changes.
   * It returns the current temporary placement of the popper.
   * This may be different from the `placement` prop if the popper has needed to update its position on the fly.
   */
  onCurrentPlacementChange?: (currentPlacement: Placement) => void

  /** The placement of the popper. */
  placement?: Placement

  /**
   * The distance between the popper and the anchor element.
   * By default, it's 0 plus half of the arrow offset, if it exists.
   */
  gutter?: number

  /** The skidding of the popper along the anchor element. */
  shift?: number

  /**
   * Controls the behavior of the popper when it overflows the viewport:
   *   - If a `boolean`, specifies whether the popper should flip to the
   *     opposite side when it overflows.
   *   - If a `string`, indicates the preferred fallback placements when it
   *     overflows. The placements must be spaced-delimited, e.g. "top left".
   */
  flip?: boolean | string

  /** Whether the popper should slide when it overflows. */
  slide?: boolean

  /** Whether the popper can overlap the anchor element when it overflows. */
  overlap?: boolean

  /**
   * Whether the popper should have the same width as the anchor element.
   * This will be exposed to CSS as `--kb-popper-anchor-width`.
   */
  sameWidth?: boolean

  /**
   * Whether the popper should fit the viewport. If this is set to true, the
   * popper positioner will have `maxWidth` and `maxHeight` set to the viewport size.
   * This will be exposed to CSS as `--kb-popper-content-available-width` and `--kb-popper-content-available-height`.
   */
  fitViewport?: boolean

  /** Whether to hide the popper when the anchor element becomes occluded. */
  hideWhenDetached?: boolean

  /** The minimum padding in order to consider the anchor element occluded. */
  detachedPadding?: number

  /** The minimum padding between the arrow and the popper corner. */
  arrowPadding?: number

  /**
   * The minimum padding between the popper and the viewport edge.
   * This will be exposed to CSS as `--kb-popper-content-overflow-padding`.
   */
  overflowPadding?: number
}

export interface PopperRootProps extends ParentProps<PopperRootOptions> {}

/**
 * Display a floating content relative to an anchor element with an optional arrow.
 */
export function PopperRoot(props: PopperRootProps) {
  const mergedProps = merge(
    {
      getAnchorRect: (anchor?: HTMLElement) => anchor?.getBoundingClientRect(),
      placement: "bottom",
      gutter: 0,
      shift: 0,
      flip: true,
      slide: true,
      overlap: false,
      sameWidth: false,
      fitViewport: false,
      hideWhenDetached: false,
      detachedPadding: 0,
      arrowPadding: 4,
      overflowPadding: 8,
    } as const,
    props,
  )

  const [positionerRef, setPositionerRef] = createSignal<HTMLElement>()
  const [arrowRef, setArrowRef] = createSignal<HTMLElement>()

  const [currentPlacement, setCurrentPlacement] = createSignal(
    untrack(() => mergedProps.placement!),
  )

  // Floating UI - reference element.
  const anchorRef = () =>
    getAnchorElement(mergedProps.anchorRef?.(), mergedProps.getAnchorRect!)

  const { direction } = useLocale()

  const positioning = () => ({
    referenceEl: anchorRef(),
    floatingEl: positionerRef(),
    arrowEl: arrowRef(),
    readingDirection: direction(),
    options: { placement: mergedProps.placement, gutter: mergedProps.gutter, overflowPadding: mergedProps.overflowPadding, shift: mergedProps.shift, flip: mergedProps.flip, slide: mergedProps.slide, overlap: mergedProps.overlap, sameWidth: mergedProps.sameWidth, fitViewport: mergedProps.fitViewport, hideWhenDetached: mergedProps.hideWhenDetached, detachedPadding: mergedProps.detachedPadding, arrowPadding: mergedProps.arrowPadding, onCurrentPlacementChange: mergedProps.onCurrentPlacementChange },
  })
  async function updatePosition({ referenceEl, floatingEl, arrowEl, options, readingDirection }: ReturnType<typeof positioning>, isCurrent: () => boolean) {
    if (!referenceEl || !floatingEl) {
      return
    }

    const arrowOffset = (arrowEl?.clientHeight || 0) / 2
    const finalGutter
      = typeof options.gutter === "number"
        ? options.gutter + arrowOffset
        : (options.gutter ?? arrowOffset)

    floatingEl.style.setProperty(
      "--kb-popper-content-overflow-padding",
      `${options.overflowPadding}px`,
    )

    // Virtual element doesn't work without this ¯\_(ツ)_/¯
    referenceEl.getBoundingClientRect()

    const middleware: Middleware[] = [
      // https://floating-ui.com/docs/offset
      offset(({ placement }) => {
        // If there's no placement alignment (*-start or *-end), we'll
        // fall back to the crossAxis offset as it also works for
        // center-aligned placements.
        const hasAlignment = !!placement.split("-")[1]

        return {
          mainAxis: finalGutter,
          crossAxis: !hasAlignment ? options.shift : undefined,
          alignmentAxis: options.shift,
        }
      }),
    ]

    if (options.flip !== false) {
      const fallbackPlacements
        = typeof options.flip === "string"
          ? options.flip.split(" ")
          : undefined

      if (
        fallbackPlacements !== undefined
        && !fallbackPlacements.every(isValidPlacement)
      ) {
        throw new Error("`flip` expects a spaced-delimited list of placements")
      }

      // https://floating-ui.com/docs/flip
      middleware.push(
        flip({
          padding: options.overflowPadding,
          fallbackPlacements,
        }),
      )
    }

    if (options.slide || options.overlap) {
      // https://floating-ui.com/docs/shift
      middleware.push(
        shift({
          mainAxis: options.slide,
          crossAxis: options.overlap,
          padding: options.overflowPadding,
        }),
      )
    }

    // https://floating-ui.com/docs/size
    middleware.push(
      size({
        padding: options.overflowPadding,
        apply({ availableWidth, availableHeight, rects }) {
          if (!isCurrent()) return
          const referenceWidth = Math.round(rects.reference.width)

          availableWidth = Math.floor(availableWidth)
          availableHeight = Math.floor(availableHeight)

          floatingEl.style.setProperty(
            "--kb-popper-anchor-width",
            `${referenceWidth}px`,
          )
          floatingEl.style.setProperty(
            "--kb-popper-content-available-width",
            `${availableWidth}px`,
          )
          floatingEl.style.setProperty(
            "--kb-popper-content-available-height",
            `${availableHeight}px`,
          )

          if (options.sameWidth) {
            floatingEl.style.width = `${referenceWidth}px`
          }

          if (options.fitViewport) {
            floatingEl.style.maxWidth = `${availableWidth}px`
            floatingEl.style.maxHeight = `${availableHeight}px`
          }
        },
      }),
    )

    // https://floating-ui.com/docs/hide
    if (options.hideWhenDetached) {
      middleware.push(hide({ padding: options.detachedPadding }))
    }

    // https://floating-ui.com/docs/arrow
    if (arrowEl) {
      middleware.push(
        arrow({ element: arrowEl, padding: options.arrowPadding }),
      )
    }

    // https://floating-ui.com/docs/computePosition
    const pos = await computePosition(referenceEl, floatingEl, {
      placement: options.placement,
      strategy: "absolute",
      middleware,
      platform: {
        ...platform,
        isRTL: () => readingDirection === "rtl",
      },
    })

    // Sync the new updated placement of floating-ui with our current placement and notify parent.
    if (!isCurrent()) return
    setCurrentPlacement(pos.placement)
    options.onCurrentPlacementChange?.(pos.placement)

    if (!floatingEl) {
      return
    }

    floatingEl.style.setProperty(
      "--kb-popper-content-transform-origin",
      getTransformOrigin(pos.placement, readingDirection),
    )

    const x = Math.round(pos.x)
    const y = Math.round(pos.y)

    let visibility: string | undefined

    if (options.hideWhenDetached) {
      visibility = pos.middlewareData.hide?.referenceHidden
        ? "hidden"
        : "visible"
    }

    // https://floating-ui.com/docs/misc#subpixel-and-accelerated-positioning
    Object.assign(floatingEl.style, {
      top: "0",
      left: "0",
      transform: `translate3d(${x}px, ${y}px, 0)`,
      visibility,
    })

    // https://floating-ui.com/docs/arrow#usage
    if (arrowEl && pos.middlewareData.arrow) {
      const { x: arrowX, y: arrowY } = pos.middlewareData.arrow

      const dir = pos.placement.split("-")[0] as BasePlacement

      Object.assign(arrowEl.style, {
        left: arrowX != null ? `${arrowX}px` : "",
        top: arrowY != null ? `${arrowY}px` : "",
        [dir]: "100%",
      })
    }
  }

  createEffect(positioning, (configuration) => {
    const { referenceEl, floatingEl } = configuration
    if (!referenceEl || !floatingEl) return
    let active = true
    const stop = autoUpdate(referenceEl, floatingEl, () => {
      void updatePosition(configuration, () => active)
    }, { elementResize: typeof ResizeObserver === "function" })
    return () => {
      active = false
      stop()
    }
  })
  createEffect(() => [positionerRef(), mergedProps.contentRef?.()] as const, ([positioner, content]) => {
    if (!positioner || !content) return
    let active = true
    queueMicrotask(() => {
      if (active) positioner.style.zIndex = getComputedStyle(content).zIndex
    })
    return () => {
      active = false
    }
  })

  const context: PopperContextValue = {
    currentPlacement,
    contentRef: () => mergedProps.contentRef?.(),
    setPositionerRef,
    setArrowRef,
  }

  return <PopperContext value={context}>{mergedProps.children}</PopperContext>
}
