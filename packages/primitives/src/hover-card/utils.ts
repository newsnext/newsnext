/*
 * Portions of this file are based on code from ariakit.
 * MIT Licensed, Copyright (c) Diego Haz.
 *
 * Credits to the Ariakit team:
 * https://github.com/ariakit/ariakit/blob/84e97943ad637a582c01c9b56d880cd95f595737/packages/ariakit/src/hovercard/__utils/polygon.ts
 * https://github.com/ariakit/ariakit/blob/f2a96973de523d67e41eec983263936c489ef3e2/packages/ariakit/src/hovercard/__utils/debug-polygon.ts
 */

import type { BasePlacement, Placement } from "../popper/utils.ts"

import type { Polygon } from "../utils/index.ts"

/**
 * Construct a polygon based on the floating element placement relative to the anchor.
 */
export function getHoverCardSafeArea(
  placement: Placement,
  anchorEl: Element,
  floatingEl: Element,
) {
  const basePlacement = placement.split("-")[0] as BasePlacement

  const anchorRect = anchorEl.getBoundingClientRect()
  const floatingRect = floatingEl.getBoundingClientRect()

  const polygon: Polygon = []

  switch (basePlacement) {
    case "top":
      polygon.push([anchorRect.left, anchorRect.top])
      polygon.push([floatingRect.left, floatingRect.bottom])
      polygon.push([floatingRect.left, floatingRect.top])
      polygon.push([floatingRect.right, floatingRect.top])
      polygon.push([floatingRect.right, floatingRect.bottom])
      polygon.push([anchorRect.right, anchorRect.top])
      break
    case "right":
      polygon.push([anchorRect.right, anchorRect.top])
      polygon.push([floatingRect.left, floatingRect.top])
      polygon.push([floatingRect.right, floatingRect.top])
      polygon.push([floatingRect.right, floatingRect.bottom])
      polygon.push([floatingRect.left, floatingRect.bottom])
      polygon.push([anchorRect.right, anchorRect.bottom])
      break
    case "bottom":
      polygon.push([anchorRect.left, anchorRect.bottom])
      polygon.push([floatingRect.left, floatingRect.top])
      polygon.push([floatingRect.left, floatingRect.bottom])
      polygon.push([floatingRect.right, floatingRect.bottom])
      polygon.push([floatingRect.right, floatingRect.top])
      polygon.push([anchorRect.right, anchorRect.bottom])
      break
    case "left":
      polygon.push([anchorRect.left, anchorRect.top])
      polygon.push([floatingRect.right, floatingRect.top])
      polygon.push([floatingRect.left, floatingRect.top])
      polygon.push([floatingRect.left, floatingRect.bottom])
      polygon.push([floatingRect.right, floatingRect.bottom])
      polygon.push([anchorRect.left, anchorRect.bottom])
      break
  }

  return polygon
}
