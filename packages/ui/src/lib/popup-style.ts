// Top-layer popups still inherit pointer-events from their DOM ancestors.
export const popupListStyle = "pointer-events-auto z-50 m-0 max-h-(--available-height) w-(--anchor-width) origin-(--transform-origin) overflow-x-hidden overflow-y-auto rounded-xl bg-background/90 p-1 text-foreground shadow-lg ring-1 ring-foreground/10 backdrop-blur-xl dark:bg-background/85"

export const popupTransition = "transition-[opacity,scale,translate] duration-100 data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:pointer-events-none data-ending-style:scale-95 data-ending-style:opacity-0 motion-reduce:transition-none"

export const popupListTransition = `${popupTransition} data-starting-style:data-[side=bottom]:-translate-y-1 data-starting-style:data-[side=top]:translate-y-1 data-starting-style:data-[side=left]:translate-x-1 data-starting-style:data-[side=right]:-translate-x-1`

export const popupItemIndicatorStyle = "pointer-events-none absolute right-2 flex size-4 items-center justify-center text-theme-600 dark:text-theme-300"
