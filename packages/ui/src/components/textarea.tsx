import type { ComponentProps } from "@solidjs/web"
import { cn } from "@newsnext/ui/lib/utils"
import { omit } from "solid-js"

function Textarea(props: ComponentProps<"textarea">) {
  const rest = omit(props, "class")
  return (<textarea data-slot="textarea" class={cn("flex field-sizing-content min-h-16 w-full resize-none rounded-xl border border-transparent bg-foreground/5 px-3 py-3 text-base transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-[3px] aria-invalid:ring-destructive/20 md:text-sm dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40", props.class)} {...rest} />)
}
export { Textarea }
