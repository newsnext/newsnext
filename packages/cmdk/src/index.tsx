import type { ComponentProps, JSX } from "@solidjs/web"
import type { CommandItemRegistration } from "./command-ranking"
import { createContext, createEffect, createMemo, createSignal, createUniqueId, omit, onSettled, useContext } from "solid-js"
import { rankCommandItems } from "./command-ranking"
// The command interaction model is adapted from cmdk 1.1.1 (MIT, Paco Coursey).
// The original license is retained in this package's LICENSE file.
interface CommandRootProps extends Omit<ComponentProps<"div">, "onKeyDown"> {
  onValueChange?: (value: string | undefined) => void
  onKeyDown?: JSX.EventHandler<HTMLDivElement, KeyboardEvent>
}
export interface CommandInputProps extends Omit<ComponentProps<"input">, "defaultValue" | "onInput" | "type" | "value"> {
}
interface CommandItemProps extends Omit<ComponentProps<"div">, "onSelect" | "onClick" | "onPointerMove" | "style"> {
  value: string
  keywords?: string[]
  disabled?: boolean
  onSelect?: (value: string) => void
  onClick?: JSX.EventHandler<HTMLDivElement, MouseEvent>
  onPointerMove?: JSX.EventHandler<HTMLDivElement, PointerEvent>
  style?: JSX.CSSProperties
}
function createCommand(props: CommandRootProps) {
  const [items, setItems] = createSignal<CommandItemRegistration[]>([])
  const [search, setSearch] = createSignal("")
  const [selected, setSelected] = createSignal<string>()
  const ranked = createMemo(() => rankCommandItems(items(), search()))
  const active = createMemo(() => {
    const id = selected()
    return id && ranked().orderedEnabledIds.includes(id) ? id : ranked().orderedEnabledIds[0]
  })
  const activeValue = createMemo(() => items().find(item => item.id === active())?.value)
  const inputId = createUniqueId()
  const listId = createUniqueId()
  createEffect(() => active(), (id) => {
    if (!id)
      return
    document.getElementById(id)?.scrollIntoView({ block: "nearest" })
  })
  createEffect(() => [activeValue(), props.onValueChange] as const, ([value, onValueChange]) => {
    onValueChange?.(value)
  })
  return { inputId, listId, ranked, search, setSearch, active, select: setSelected, register: (item: CommandItemRegistration) => setItems((current) => {
    const index = current.findIndex(candidate => candidate.id === item.id)
    if (index < 0)
      return [...current, item]
    return current.map((candidate, i) => i === index ? item : candidate)
  }), unregister: (id: string) => setItems(current => current.filter(item => item.id !== id)), move: (delta: number) => {
    const ids = ranked().orderedEnabledIds
    const current = active()
    setSelected(ids[Math.max(0, Math.min(ids.length - 1, (current ? ids.indexOf(current) : -1) + delta))])
  } }
}
const Context = createContext<ReturnType<typeof createCommand> | null>(null)
const GroupContext = createContext<string | null>(null)
function useCommand() {
  const value = useContext(Context)
  if (!value)
    throw new Error("Command components require CommandRoot")
  return value
}
export function CommandRoot(props: CommandRootProps) {
  const command = createCommand(props)
  return (
    <Context value={command}>
      <div
        {...omit(props, "onKeyDown", "onValueChange")}
        tabindex={-1}
        cmdk-root=""
        onKeyDown={(event) => {
          props.onKeyDown?.(event)
          if (event.defaultPrevented || event.isComposing || event.keyCode === 229)
            return
          if (event.key === "ArrowDown" || (event.ctrlKey && ["n", "j"].includes(event.key))) {
            event.preventDefault()
            command.move(1)
          } else if (event.key === "ArrowUp" || (event.ctrlKey && ["p", "k"].includes(event.key))) {
            event.preventDefault()
            command.move(-1)
          } else if (event.key === "Home" || event.key === "End") {
            event.preventDefault()
            const ids = command.ranked().orderedEnabledIds
            command.select(event.key === "Home" ? ids[0] : ids.at(-1))
          } else if (event.key === "Enter") {
            const id = command.active()
            if (id) {
              event.preventDefault()
              document.getElementById(id)?.click()
            }
          }
        }}
      />
    </Context>
  )
}
export function CommandInput(props: CommandInputProps) {
  const command = useCommand()
  return <input {...props} id={command.inputId} type="text" role="combobox" cmdk-input="" autocomplete="off" autocorrect="off" spellcheck={false} aria-autocomplete="list" aria-controls={command.listId} aria-expanded="true" aria-activedescendant={command.active()} value={command.search()} onInput={event => command.setSearch(event.currentTarget.value)} />
}
export function CommandList(props: ComponentProps<"div"> & {
  label?: string
}) {
  const command = useCommand()
  return <div {...omit(props, "children", "label")} id={command.listId} cmdk-list="" role="listbox" tabindex={-1} aria-label={props.label ?? "Suggestions"} aria-activedescendant={command.active()}><div cmdk-list-sizer="" class="flex flex-col">{props.children}</div></div>
}
export function CommandEmpty(props: ComponentProps<"div">) {
  const command = useCommand()
  return <div {...props} cmdk-empty="" role="presentation" hidden={command.ranked().visibleIds.size > 0} />
}
export function CommandGroup(props: Omit<ComponentProps<"div">, "style"> & {
  heading: JSX.Element
  style?: JSX.CSSProperties
}) {
  const id = createUniqueId()
  const headingId = createUniqueId()
  const command = useCommand()
  return (
    <div {...omit(props, "children", "heading", "style")} cmdk-group="" role="presentation" hidden={!command.ranked().groupOrder.has(id)} style={{ ...props.style, order: command.ranked().groupOrder.get(id) }}>
      <div cmdk-group-heading="" aria-hidden="true" id={headingId}>{props.heading}</div>
      <div cmdk-group-items="" role="group" aria-labelledby={headingId} class="flex flex-col"><GroupContext value={id}>{props.children}</GroupContext></div>
    </div>
  )
}
export function CommandItem(props: CommandItemProps) {
  const command = useCommand()
  const groupId = useContext(GroupContext) ?? undefined
  const id = createUniqueId()
  createEffect(() => ({ value: props.value.trim(), keywords: (props.keywords ?? []).map(word => word.trim()), disabled: props.disabled ?? false }), (item) => {
    command.register({ id, groupId, ...item })
  })
  onSettled(() => () => command.unregister(id))
  return (
    <div
      {...omit(props, "children", "value", "keywords", "disabled", "onSelect", "onClick", "onPointerMove", "style")}
      id={id}
      cmdk-item=""
      role="option"
      hidden={!command.ranked().visibleIds.has(id)}
      aria-disabled={props.disabled ? "true" : "false"}
      aria-selected={command.active() === id ? "true" : "false"}
      data-disabled={props.disabled ? "true" : "false"}
      data-selected={command.active() === id ? "true" : "false"}
      data-value={props.value.trim()}
      style={{ ...props.style, order: command.ranked().itemOrder.get(id) }}
      onPointerMove={(event) => {
        props.onPointerMove?.(event)
        if (!props.disabled && !event.defaultPrevented)
          command.select(id)
      }}
      onClick={(event) => {
        props.onClick?.(event)
        if (!props.disabled && !event.defaultPrevented) {
          command.select(id)
          props.onSelect?.(props.value.trim())
        }
      }}
    >
      {props.children}
    </div>
  )
}
