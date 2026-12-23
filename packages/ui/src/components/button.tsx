import type { ComponentProps, JSX } from "@solidjs/web"
import type { VariantProps } from "tailwind-variants"
import { Button as PrimitiveButton } from "@ui-sdk/solid/button"
import { omit } from "solid-js"
import { tv } from "tailwind-variants"
import { inlineControlHeight } from "../lib/control-style"
// Reserve border space for caller overrides without drawing a resting outline.
const buttonClassName = tv({
  base: "inline-flex shrink-0 items-center justify-center border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-[color,background-color,border-color,box-shadow,opacity,scale] outline-none select-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50 motion-safe:enabled:active:not-aria-[haspopup]:scale-[0.97] motion-reduce:transition-none disabled:cursor-not-allowed disabled:opacity-100 aria-invalid:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  variants: {
    variant: {
      default: "primary-surface bg-primary text-primary-foreground enabled:hover:bg-primary/90",
      secondary: "bg-foreground/5 text-foreground enabled:hover:bg-foreground/8 aria-expanded:bg-foreground/8 dark:bg-white/5 dark:enabled:hover:bg-white/8 dark:aria-expanded:bg-white/8",
      ghost: "bg-transparent text-inherit",
    },
    tone: { theme: "" },
    shape: { pill: "rounded-full", row: "curve-row clip-control" },
    size: {
      default: "h-(--control-height) gap-2 px-3",
      xs: `${inlineControlHeight} gap-1 px-2 text-xs [&_svg:not([class*='size-'])]:size-3`,
      sm: "h-(--control-compact) gap-1 px-3",
      icon: "size-(--control-height) p-0",
    },
  },
  compoundVariants: [
    { variant: "secondary", class: "bg-[linear-gradient(180deg,rgb(255_255_255_/_10%),rgb(255_255_255_/_3%))] shadow-[inset_0_1px_0_var(--control-highlight)]" },
    {
      variant: "default",
      tone: "theme",
      class: "bg-theme-500 enabled:hover:bg-theme-500/90 focus-visible:border-theme-400 focus-visible:ring-theme-400/30",
    },
  ],
  defaultVariants: { variant: "default", shape: "pill", size: "default" },
})
function Button(props: Omit<ComponentProps<typeof PrimitiveButton>, "class"> & VariantProps<typeof buttonClassName> & { class?: string }): JSX.Element {
  const rest = omit(props, "class", "variant", "tone", "shape", "size", "onClick")
  return (
    <PrimitiveButton
      class={buttonClassName({
        variant: props.variant,
        tone: props.tone,
        shape: props.shape,
        size: props.size,
        class: props.class,
      })}
      onClick={(event, details) => {
        const handler = props.onClick
        // Callers own their pending and retry state.
        if (typeof handler === "function")
          handler(event, details)
        else if (handler)
          handler[0](handler[1], event, details)
      }}
      {...rest}
    />
  )
}
export { Button, buttonClassName }
