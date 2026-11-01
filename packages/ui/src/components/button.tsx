import type { ComponentProps, JSX } from "@solidjs/web"
import type { VariantProps } from "tailwind-variants"
import * as ButtonPrimitive from "@newsnext/primitives/button"
import { cn } from "@newsnext/ui/lib/utils"
import { omit } from "solid-js"
import { tv } from "tailwind-variants"
// Transparent border reserves focus/invalid border space so swapping border color never shifts layout; bg-clip-padding keeps the fill from bleeding under it.
const buttonVariants = tv({
  base: "group/button inline-flex shrink-0 items-center justify-center rounded-3xl border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 enabled:active:not-aria-[haspopup]:translate-y-px disabled:cursor-not-allowed aria-invalid:border-destructive aria-invalid:ring-[3px] aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  variants: {
    variant: {
      default: "bg-primary text-primary-foreground enabled:hover:bg-primary/80",
      outline: "border-border bg-input/30 enabled:hover:bg-input/50 enabled:hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground",
      secondary: "bg-secondary text-secondary-foreground enabled:hover:bg-secondary/80 aria-expanded:bg-secondary aria-expanded:text-secondary-foreground",
      ghost: "enabled:hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground",
      destructive: "bg-destructive/10 text-destructive enabled:hover:bg-destructive/20 focus-visible:border-destructive/40 focus-visible:ring-destructive/20 dark:bg-destructive/20 dark:enabled:hover:bg-destructive/30 dark:focus-visible:ring-destructive/40",
      link: "text-primary underline-offset-4 enabled:hover:underline",
      transparent: "bg-transparent",
    },
    tone: {
      theme: "",
    },
    size: {
      "default": "h-9 gap-1.5 px-3 has-data-[icon=inline-end]:pr-2.5 has-data-[icon=inline-start]:pl-2.5",
      "xs": "h-6 gap-1 px-2.5 text-xs has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2 [&_svg:not([class*='size-'])]:size-3",
      "sm": "h-8 gap-1 px-3 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
      "lg": "h-10 gap-1.5 px-4 has-data-[icon=inline-end]:pr-3 has-data-[icon=inline-start]:pl-3",
      "icon": "size-9",
      "icon-xs": "size-6 [&_svg:not([class*='size-'])]:size-3",
      "icon-sm": "size-8",
      "icon-lg": "size-10",
      "icon-fit": "size-auto gap-0 p-0 [&_svg:not([class*='size-'])]:size-[1.2em]",
    },
  },
  compoundVariants: [
    {
      variant: "default",
      tone: "theme",
      class: "bg-theme-500 text-primary-foreground enabled:hover:bg-theme-500/80",
    },
    {
      variant: "outline",
      tone: "theme",
      class: "border-theme-400/30 bg-transparent text-theme-600 enabled:hover:bg-theme-500/10 enabled:hover:text-theme-700 focus-visible:border-theme-400 focus-visible:ring-theme-400/30 dark:text-theme-300 dark:enabled:hover:text-theme-200",
    },
  ],
  defaultVariants: {
    variant: "default",
    size: "default",
  },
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
export { Button, buttonVariants }
