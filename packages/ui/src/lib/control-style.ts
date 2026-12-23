export const controlSurfaceStyle = "h-(--control-height) min-w-0 curve-row clip-control border border-transparent bg-foreground/5 px-3 transition-colors outline-none"
export const inlineControlHeight = "h-(--control-inline) [--curve-limit:calc(var(--control-inline)/2)]"
export const inlineControlStyle = `${inlineControlHeight} px-2 py-0 text-left leading-none shadow-none hover:bg-background/40 focus-visible:bg-background/60 focus-visible:ring-1 focus-visible:ring-ring/30`
export const controlFocusStyle = "focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
export const controlInvalidStyle = "aria-invalid:border-destructive aria-invalid:ring-[3px] aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40"
