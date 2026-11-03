import type { ComponentProps, JSX } from "@solidjs/web"
import type { VariantProps } from "tailwind-variants"
import * as ButtonPrimitive from "@newsnext/primitives/button"
import { cn } from "@newsnext/ui/lib/utils"
import { omit } from "solid-js"
import { tv } from "tailwind-variants"
// Reserve border space for caller overrides without drawing a resting outline.
const buttonVariants = tv({
  base: "inline-flex shrink-0 items-center justify-center rounded-3xl border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50 motion-safe:enabled:active:not-aria-[haspopup]:scale-[0.97] motion-reduce:transition-none disabled:cursor-not-allowed aria-invalid:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  variants: {
    variant: {
      default: "primary-surface bg-primary text-primary-foreground enabled:hover:bg-primary/90",
      secondary: "bg-foreground/5 text-foreground enabled:hover:bg-foreground/8 aria-expanded:bg-foreground/8 dark:bg-white/5 dark:enabled:hover:bg-white/8 dark:aria-expanded:bg-white/8",
      ghost: "bg-transparent",
    },
    tone: { theme: "" },
    size: {
      default: "h-9 gap-1.5 px-3",
      xs: "h-6 gap-1 px-2.5 text-xs [&_svg:not([class*='size-'])]:size-3",
      sm: "h-8 gap-1 px-3",
      icon: "size-9",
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
  defaultVariants: { variant: "default", size: "default" },
})
function Button(props: ButtonPrimitive.ButtonRootProps<"button"> & ComponentProps<"button"> & VariantProps<typeof buttonVariants>): JSX.Element {
  const rest = omit(props, "class", "variant", "tone", "size")
  return (
    <ButtonPrimitive.Root
      data-slot="button"
      class={buttonVariants({
        variant: props.variant,
        tone: props.tone,
        size: props.size,
        class: cn(props.class),
      })}
      {...rest}
    />
  )
}
export { Button }
