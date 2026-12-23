import { INSET_STEPS, SPACING } from "@newsnext/shared/theme"

// Top-layer popups still inherit pointer-events from their DOM ancestors.
export const popupListStyle = "pointer-events-auto z-50 m-0 max-h-(--available-height) w-(--anchor-width) origin-(--transform-origin) overflow-visible bg-transparent curve-popup text-foreground popup-elevation"

export const popupOffset = 2 * SPACING
export const popupInset = INSET_STEPS.popup * SPACING
export const popupItemStyle = "relative flex min-h-(--control-compact) cursor-default items-center gap-2 curve-option clip-highlight px-2 py-1 text-sm outline-none select-none data-highlighted:bg-foreground/5 data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"

export const popupTransition = "transition-[opacity,scale,translate] duration-100 data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:pointer-events-none data-ending-style:scale-95 data-ending-style:opacity-0 motion-reduce:transition-none"

export const popupListTransition = `${popupTransition} data-starting-style:data-[side=bottom]:-translate-y-1 data-starting-style:data-[side=top]:translate-y-1 data-starting-style:data-[side=left]:translate-x-1 data-starting-style:data-[side=right]:-translate-x-1`

export const popupItemIndicatorStyle = "pointer-events-none absolute right-2 flex size-4 items-center justify-center text-theme-600 dark:text-theme-300"
