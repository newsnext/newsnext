import type { ComponentProps, JSX } from "@solidjs/web"
import { PhMagnifyingGlassIcon as MagnifyingGlassIcon } from "@newsnext/ui/components/icons"
import { InputGroup, InputGroupAddon } from "@newsnext/ui/components/input-group"
import { useOverlayScrollbars } from "@newsnext/ui/hooks/use-overlay-scrollbars"
import { cn } from "@newsnext/ui/lib/utils"
import { Command as CommandRoot, CommandEmpty as CommandEmptyPrimitive, CommandGroup as CommandGroupPrimitive, CommandGroupLabel, CommandInput as CommandInputPrimitive, CommandItem as CommandItemPrimitive, CommandList as CommandListPrimitive, createCommandController } from "@ui-sdk/solid/command"
import { createEffect, omit } from "solid-js"

function Command(props: Omit<ComponentProps<typeof CommandRoot>, "class" | "controller" | "onAction" | "onValueChange"> & {
  class?: string
  highlightOnHover?: boolean
  onValueChange?: (value: string | null) => void
}) {
  const controller = createCommandController()
  return (
    <CommandRoot
      {...omit(props, "class", "highlightOnHover", "onValueChange")}
      class={cn("flex size-full flex-col overflow-hidden rounded-3xl bg-background p-1 text-foreground", props.class)}
      controller={controller}
      onValueChange={(value, details) => {
        if (props.highlightOnHover === false && details.reason === "item-hover") details.cancel()
        else props.onValueChange?.(value)
      }}
      onAction={(value) => {
        if (props.highlightOnHover === false) controller.setValue(value)
      }}
    />
  )
}
interface CommandInputProps extends Omit<ComponentProps<typeof CommandInputPrimitive>, "class"> {
  class?: string
  inputGroupClassName?: string
  wrapperClassName?: string
}
function CommandInput(props: CommandInputProps) {
  const rest = omit(props, "class", "inputGroupClassName", "wrapperClassName")
  return (
    <div data-slot="command-input-wrapper" class={cn("p-1 pb-0", props.wrapperClassName)}>
      <InputGroup class={cn("h-9", props.inputGroupClassName)}>
        <CommandInputPrimitive class={cn("w-full text-sm outline-hidden disabled:cursor-not-allowed disabled:opacity-50", props.class)} {...rest} />
        <InputGroupAddon>
          <MagnifyingGlassIcon class="size-4 shrink-0 opacity-50" />
        </InputGroupAddon>
      </InputGroup>
    </div>
  )
}
function CommandList(props: Omit<ComponentProps<typeof CommandListPrimitive>, "class"> & { class?: string }) {
  const rest = omit(props, "class", "ref")
  const scrollRef = useOverlayScrollbars()
  return (<CommandListPrimitive ref={[scrollRef, props.ref]} class={cn("max-h-72 scroll-py-1 overflow-x-hidden overflow-y-auto outline-none", props.class)} {...rest} />)
}
function CommandEmpty(props: Omit<ComponentProps<typeof CommandEmptyPrimitive>, "class"> & { class?: string }) {
  const rest = omit(props, "class")
  return (<CommandEmptyPrimitive class={cn("py-6 text-center text-sm not-data-empty:sr-only not-data-empty:min-h-0", props.class)} {...rest} />)
}
function CommandGroup(props: Omit<ComponentProps<typeof CommandGroupPrimitive>, "class" | "children"> & { class?: string, heading?: string, children?: ComponentProps<"div">["children"] }) {
  const rest = omit(props, "class", "heading", "children")
  return (
    <CommandGroupPrimitive class={cn("overflow-hidden p-1 text-foreground **:data-[slot=command-group-label]:px-3 **:data-[slot=command-group-label]:py-2 **:data-[slot=command-group-label]:text-xs **:data-[slot=command-group-label]:font-medium **:data-[slot=command-group-label]:text-muted-foreground", props.class)} {...rest}>
      {props.heading && <CommandGroupLabel>{props.heading}</CommandGroupLabel>}
      {props.children}
    </CommandGroupPrimitive>
  )
}
function CommandHighlight(props: { value: string, highlighted: boolean, onChange: (value: string, highlighted: boolean) => void, children?: JSX.Element }) {
  createEffect(() => [props.value, props.highlighted] as const, ([value, highlighted]) => {
    if (!highlighted) return
    props.onChange(value, true)
    return () => props.onChange(value, false)
  })
  return props.children
}
function CommandItem(props: Omit<ComponentProps<typeof CommandItemPrimitive>, "class" | "children" | "value"> & {
  class?: string
  children?: JSX.Element
  value: string
  onHighlightChange?: (value: string, highlighted: boolean) => void
}) {
  return (
    <CommandItemPrimitive
      {...omit(props, "class", "children", "onHighlightChange")}
      class={cn("group/command-item relative flex cursor-default items-center gap-2 rounded-lg px-3 py-2 text-sm outline-hidden select-none in-data-[slot=dialog-content]:rounded-2xl data-disabled:pointer-events-none data-disabled:opacity-50 data-highlighted:bg-muted data-highlighted:text-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 data-highlighted:*:[svg]:text-foreground", props.class)}
    >
      {state => props.onHighlightChange
        ? <CommandHighlight value={props.value} highlighted={state.highlighted} onChange={props.onHighlightChange}>{props.children}</CommandHighlight>
        : props.children}
    </CommandItemPrimitive>
  )
}
export { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList }
