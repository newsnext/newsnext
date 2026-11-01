import type { ComponentProps } from "@solidjs/web"
import type { VariantProps } from "tailwind-variants"
import { Button } from "@newsnext/ui/components/button"
import { Input } from "@newsnext/ui/components/input"
import { Textarea } from "@newsnext/ui/components/textarea"
import { cn } from "@newsnext/ui/lib/utils"
import { omit } from "solid-js"
import { tv } from "tailwind-variants"

const inputGroupStyle = tv({
  base: "group/input-group relative flex h-9 w-full min-w-0 items-center rounded-3xl border border-input bg-input/30 transition-colors outline-none in-data-[slot=combobox-content]:focus-within:border-inherit in-data-[slot=combobox-content]:focus-within:ring-0 has-data-[align=block-end]:rounded-2xl has-data-[align=block-start]:rounded-2xl has-[[data-slot=input-group-control]:focus-visible]:border-ring has-[[data-slot=input-group-control]:focus-visible]:ring-[3px] has-[[data-slot=input-group-control]:focus-visible]:ring-ring/50 has-[[data-slot][aria-invalid=true]]:border-destructive has-[[data-slot][aria-invalid=true]]:ring-[3px] has-[[data-slot][aria-invalid=true]]:ring-destructive/20 has-[textarea]:rounded-xl has-[>[data-align=block-end]]:h-auto has-[>[data-align=block-end]]:flex-col has-[>[data-align=block-start]]:h-auto has-[>[data-align=block-start]]:flex-col has-[>textarea]:h-auto dark:has-[[data-slot][aria-invalid=true]]:ring-destructive/40 has-[>[data-align=block-end]]:[&>input]:pt-3 has-[>[data-align=block-start]]:[&>input]:pb-3 has-[>[data-align=inline-end]]:[&>input]:pr-1.5 has-[>[data-align=inline-start]]:[&>input]:pl-1.5",
})
const inputGroupAddonStyle = tv({
  base: "flex items-center gap-2 text-sm text-muted-foreground [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4",
})
const inputGroupInputStyle = tv({
  base: "flex-1 rounded-none border-0 bg-transparent shadow-none ring-0 focus-visible:ring-0 aria-invalid:ring-0 dark:bg-transparent",
})
const inputGroupTextareaStyle = tv({
  base: "flex-1 resize-none rounded-none border-0 bg-transparent py-2 shadow-none ring-0 focus-visible:ring-0 aria-invalid:ring-0 dark:bg-transparent",
})
function InputGroup(props: ComponentProps<"div">) {
  const rest = omit(props, "class")
  return (<div data-slot="input-group" role="group" class={inputGroupStyle({ class: cn(props.class) })} {...rest} />)
}
const inputGroupAddonVariants = tv({
  base: "flex h-auto cursor-text items-center justify-center gap-2 py-2 text-sm font-medium text-muted-foreground select-none group-data-disabled/input-group:opacity-50 **:data-[slot=kbd]:rounded-3xl **:data-[slot=kbd]:bg-muted-foreground/10 **:data-[slot=kbd]:px-1.5 [&>svg:not([class*='size-'])]:size-4",
  variants: {
    align: {
      "inline-start": "order-first pl-3 has-[>button]:-ml-1 has-[>kbd]:ml-[-0.15rem]",
      "inline-end": "order-last pr-3 has-[>button]:-mr-1 has-[>kbd]:mr-[-0.15rem]",
      "block-start": "order-first w-full justify-start px-3 pt-3 group-has-[>input]/input-group:pt-3 [.border-b]:pb-3",
      "block-end": "order-last w-full justify-start px-3 pb-3 group-has-[>input]/input-group:pb-3 [.border-t]:pt-3",
    },
  },
  defaultVariants: {
    align: "inline-start",
  },
})
function InputGroupAddon(props: ComponentProps<"div"> & VariantProps<typeof inputGroupAddonVariants>) {
  const rest = omit(props, "class", "align")
  return (
    <div
      role="group"
      data-slot="input-group-addon"
      data-align={props.align ?? "inline-start"}
      class={inputGroupAddonVariants({ align: props.align ?? "inline-start", class: cn(props.class) })}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest("button")) {
          return
        }
        e.currentTarget.parentElement?.querySelector("input")?.focus()
      }}
      {...rest}
    />
  )
}
const inputGroupButtonVariants = tv({
  base: "flex items-center gap-2 rounded-3xl text-sm shadow-none",
  variants: {
    size: {
      "xs": "h-6 gap-1 px-1.5 [&>svg:not([class*='size-'])]:size-3.5",
      "sm": "",
      "icon-xs": "size-6 p-0 has-[>svg]:p-0",
      "icon-sm": "size-8 p-0 has-[>svg]:p-0",
    },
  },
  defaultVariants: {
    size: "xs",
  },
})
function InputGroupButton(props: Omit<ComponentProps<typeof Button>, "size" | "type"> & VariantProps<typeof inputGroupButtonVariants> & {
  type?: "button" | "submit" | "reset"
}) {
  const rest = omit(props, "class", "type", "variant", "size")
  return (
    <Button
      type={props.type ?? "button"}
      data-size={props.size ?? "xs"}
      variant={props.variant ?? "ghost"}
      class={inputGroupButtonVariants({
        size: props.size ?? "xs",
        class: cn(props.class),
      })}
      {...rest}
    />
  )
}
function InputGroupText(props: ComponentProps<"span">) {
  const rest = omit(props, "class")
  return (<span class={inputGroupAddonStyle({ class: cn(props.class) })} {...rest} />)
}
function InputGroupInput(props: ComponentProps<"input">) {
  const rest = omit(props, "class")
  return (<Input data-slot="input-group-control" class={inputGroupInputStyle({ class: cn(props.class) })} {...rest} />)
}
function InputGroupTextarea(props: ComponentProps<"textarea">) {
  const rest = omit(props, "class")
  return (<Textarea data-slot="input-group-control" class={inputGroupTextareaStyle({ class: cn(props.class) })} {...rest} />)
}
export { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput, InputGroupText, InputGroupTextarea }
