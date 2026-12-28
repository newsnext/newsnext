import type { ComponentProps, JSX } from "@solidjs/web"
import { ContentDialogContent, DialogDescription, DialogTitle } from "@newsnext/ui/components/dialog"
import { PhMagnifyingGlass } from "@newsnext/ui/components/icons"
import { InputGroup, InputGroupAddon } from "@newsnext/ui/components/input-group"
import { SquircleBox } from "@newsnext/ui/components/squircle"
import { overlayScrollbarsRef } from "@newsnext/ui/hooks/use-overlay-scrollbars"
import { cn } from "@newsnext/ui/lib/utils"
import { Command as CommandRoot, CommandEmpty as CommandEmptyPrimitive, CommandGroup as CommandGroupPrimitive, CommandGroupLabel, CommandInput as CommandInputPrimitive, CommandItem as CommandItemPrimitive, CommandList as CommandListPrimitive, createCommandController } from "@ui-sdk/solid/command"
import { createEffect, createSignal, omit } from "solid-js"

export function Command(props: Omit<ComponentProps<typeof CommandRoot>, "class" | "controller" | "onAction" | "onValueChange"> & {
  class?: string
  highlightOnHover?: boolean
  onValueChange?: (value: string | null) => void
}) {
  const controller = createCommandController()
  return (
    <CommandRoot
      {...omit(props, "class", "highlightOnHover", "onValueChange")}
      class={cn("flex size-full flex-col gap-(--inset-panel) overflow-hidden curve-panel clip-squircle bg-background p-(--inset-panel) text-foreground", props.class)}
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

export function CommandInput(props: CommandInputProps) {
  const rest = omit(props, "class", "inputGroupClassName", "wrapperClassName")
  return (
    <div data-slot="command-input-wrapper" class={props.wrapperClassName}>
      <InputGroup class={props.inputGroupClassName}>
        <CommandInputPrimitive class={cn("w-full text-sm outline-hidden disabled:cursor-not-allowed disabled:opacity-50", props.class)} {...rest} />
        <InputGroupAddon>
          <PhMagnifyingGlass class="size-4 shrink-0 opacity-50" />
        </InputGroupAddon>
      </InputGroup>
    </div>
  )
}

export function CommandList(props: Omit<ComponentProps<typeof CommandListPrimitive>, "class"> & { class?: string }) {
  const rest = omit(props, "class", "ref")
  const scrollRef = overlayScrollbarsRef()
  return (<CommandListPrimitive ref={[scrollRef, props.ref]} class={cn("max-h-72 scroll-py-1 overflow-x-hidden overflow-y-auto outline-none", props.class)} {...rest} />)
}

export function CommandEmpty(props: Omit<ComponentProps<typeof CommandEmptyPrimitive>, "class"> & { class?: string }) {
  const rest = omit(props, "class")
  return (<CommandEmptyPrimitive class={cn("py-6 text-center text-sm not-data-empty:sr-only not-data-empty:min-h-0", props.class)} {...rest} />)
}

export function CommandGroup(props: Omit<ComponentProps<typeof CommandGroupPrimitive>, "class" | "children"> & { class?: string, heading?: string, children?: ComponentProps<"div">["children"] }) {
  const rest = omit(props, "class", "heading", "children")
  return (
    <CommandGroupPrimitive class={cn("overflow-hidden pb-2 text-foreground last:pb-0 **:data-[slot=command-group-label]:px-3 **:data-[slot=command-group-label]:py-2 **:data-[slot=command-group-label]:text-xs **:data-[slot=command-group-label]:font-medium **:data-[slot=command-group-label]:text-muted-foreground", props.class)} {...rest}>
      {props.heading && <CommandGroupLabel>{props.heading}</CommandGroupLabel>}
      {props.children}
    </CommandGroupPrimitive>
  )
}

// Follow the mounted highlight, including the initial match and removal during filtering.
export function createCommandSelection<T>() {
  const [selected, setSelected] = createSignal<T>()
  function track(item: T) {
    return (highlighted: boolean) => {
      if (highlighted) setSelected(() => item)
      else setSelected(current => current === item ? undefined : current)
    }
  }
  return { selected, track }
}

export function CommandItem(props: Omit<ComponentProps<typeof CommandItemPrimitive>, "class" | "children" | "value"> & {
  class?: string
  children?: JSX.Element
  value: string
  onHighlightChange?: (highlighted: boolean) => void
}) {
  return (
    <CommandItemPrimitive
      {...omit(props, "class", "children", "onHighlightChange")}
      class={cn("group/command-item relative flex cursor-default items-center gap-2 curve-row clip-highlight px-3 py-2 text-sm outline-hidden select-none in-data-[slot=dialog-content]:curve-result data-disabled:pointer-events-none data-disabled:opacity-50 data-highlighted:bg-muted data-highlighted:text-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 data-highlighted:*:[svg]:text-foreground", props.class)}
    >
      {(state) => {
        const onChange = props.onHighlightChange
        if (onChange) {
          createEffect(() => state.highlighted, (highlighted) => {
            if (!highlighted) return
            onChange(true)
            return () => onChange(false)
          })
        }
        return props.children
      }}
    </CommandItemPrimitive>
  )
}

export function isMobileSearch() {
  return window.matchMedia("(width < 40rem), (pointer: coarse)").matches
}

export function CommandDialogContent(props: {
  title: string
  description?: string
  hidden?: boolean
  children: JSX.Element
}) {
  const hidden = () => props.hidden ? "pointer-events-none opacity-0 transition-none" : undefined
  return (
    <ContentDialogContent
      initialFocus={isMobileSearch() ? "content" : "auto"}
      class={cn("curve-command dialog-elevation overflow-visible h-[min(31.75rem,calc(100dvh-2rem))] max-sm:h-[calc(100dvh-2rem)] sm:max-w-lg sm:has-[[data-slot=command-preview]]:max-w-[min(50.5rem,calc(100%-2rem))]", hidden())}
      overlayClassName={hidden()}
      variant="bare"
      surfaceClassName="isolate p-(--inset-command)"
    >
      {/* Round the background without clipping interactive previews. */}
      <SquircleBox aria-hidden="true" radius="command" class="pointer-events-none absolute inset-0 -z-10 bg-background dialog-surface zenith-theme-400/30" />
      <DialogTitle class="sr-only">{props.title}</DialogTitle>
      {props.description && <DialogDescription class="sr-only">{props.description}</DialogDescription>}
      <div class="grid min-h-0 min-w-0 grid-flow-col auto-cols-fr grid-cols-1 grid-rows-1 max-sm:flex max-sm:flex-col">
        {props.children}
      </div>
    </ContentDialogContent>
  )
}

export function CommandPanel(props: {
  label: string
  placeholder?: string
  highlightOnHover?: boolean
  multiselectable?: boolean
  empty?: JSX.Element
  inputAction?: JSX.Element
  previewOpen?: boolean
  onInputFocus?: () => void
  children: JSX.Element
  footer?: JSX.Element
}) {
  return (
    <div class="flex min-h-0 min-w-0 flex-col max-sm:contents">
      <Command class={cn("relative min-h-0 min-w-0 flex-1 gap-0 rounded-none bg-transparent p-0", props.previewOpen && "max-sm:h-auto max-sm:flex-none")} highlightOnHover={props.highlightOnHover}>
        <div class="flex shrink-0 items-center">
          <CommandInput wrapperClassName="min-w-0 flex-1" onFocus={props.onInputFocus} autofocus={!isMobileSearch()} aria-label={props.label} placeholder={props.placeholder ?? props.label} inputGroupClassName="h-12 gap-2 rounded-none border-0 bg-transparent px-(--inset-panel) transition-none has-[>:is(input,textarea):focus-visible]:ring-0" class="placeholder:text-foreground/50" />
          {props.inputAction}
        </div>
        <CommandList
          aria-multiselectable={props.multiselectable ? "true" : undefined}
          class={cn("min-h-0 max-h-none flex-1 p-(--inset-panel)", props.previewOpen && "max-sm:hidden")}
          onClick={(event) => {
            if (!(event.target instanceof Element) || !event.target.closest("[role=option]:not([data-disabled])") || !isMobileSearch()) return
            event.currentTarget.closest<HTMLElement>("[role=dialog]")?.focus({ preventScroll: true })
          }}
        >
          {props.children}
          {props.empty && (
            <CommandEmpty class="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-muted-foreground">
              <PhMagnifyingGlass class="size-6 opacity-60" />
              {props.empty}
            </CommandEmpty>
          )}
        </CommandList>
        {/* Paint the edge fade over the results without masking the scrolling layer. */}
        <div aria-hidden="true" class="pointer-events-none absolute inset-x-0 top-12 bottom-0 bg-[linear-gradient(color-mix(in_srgb,var(--color-theme-400)_3.5%,var(--background)),transparent_0.5rem,transparent_calc(100%_-_0.5rem),var(--background))]" />
      </Command>
      <div class="order-last flex shrink-0 flex-col empty:hidden">{props.footer}</div>
    </div>
  )
}

export function CommandPreview(props: { label: string, hidden?: boolean, children: JSX.Element }) {
  return (
    <aside data-slot="command-preview" aria-label={props.label} hidden={props.hidden} class="min-h-0 min-w-0 flex-1 overflow-hidden">
      {props.children}
    </aside>
  )
}
