import type { ComponentProps, JSX } from "@solidjs/web"
import { cn } from "@newsnext/ui/lib/utils"
import { omit } from "solid-js"
import { tv } from "tailwind-variants"

const inputStyle = tv({
  base: "h-9 w-full min-w-0 rounded-3xl border border-input bg-input/30 px-3 py-1 text-base transition-colors outline-none file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-[3px] aria-invalid:ring-destructive/20 md:text-sm dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
  variants: {
    variant: { inline: "h-6 border-transparent bg-transparent px-2 py-0 text-left text-sm leading-none shadow-none hover:bg-background/40 focus-visible:border-input/50 focus-visible:bg-background/60 focus-visible:ring-1 focus-visible:ring-ring/30" },
  },
})
type InputVariant = "default" | "inline"
interface InputProps extends ComponentProps<"input"> {
  variant?: InputVariant
}
function Input(props: InputProps): JSX.Element {
  const rest = omit(props, "class", "type", "variant")
  return (<input type={props.type} data-slot="input" data-variant={props.variant ?? "default"} class={inputStyle({ variant: props.variant === "inline" ? "inline" : undefined, class: cn(props.class) })} {...rest} />)
}
export { Input }
export type { InputProps, InputVariant }
