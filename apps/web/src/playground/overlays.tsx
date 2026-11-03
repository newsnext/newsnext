import { Button } from "@newsnext/ui/components/button"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@newsnext/ui/components/dialog"
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from "@newsnext/ui/components/dropdown-menu"
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@newsnext/ui/components/hover-card"
import { Input } from "@newsnext/ui/components/input"
import { createSignal, For } from "solid-js"
import { initializeState, State, StateGrid } from "./section"
import { StateFrame } from "./state-frame"

export function DialogExample(props: { state: "closed" | "empty" | "filled" | "invalid" | "saving" }) {
  const [open, setOpen] = createSignal(() => props.state !== "closed")
  const [name, setName] = createSignal<string>(() => props.state === "filled" || props.state === "saving" ? "Morning reading" : "")
  const [saved, setSaved] = createSignal("")
  return (
    <div class="space-y-3">
      <Dialog open={open()} onOpenChange={setOpen}>
        <DialogTrigger as={Button} variant="secondary">Create board</DialogTrigger>
        <DialogContent onOpenAutoFocus={(event) => {
          if (props.state !== "closed") event.preventDefault()
        }}
        >
          <form
            class="space-y-5 p-5"
            onSubmit={(event) => {
              event.preventDefault()
              if (name().trim()) {
                setSaved(name().trim())
                setOpen(false)
              }
            }}
          >
            <DialogTitle>Create board</DialogTitle>
            <DialogDescription>Choose a name for your daily reading.</DialogDescription>
            <label class="grid gap-2 text-sm">
              Board name
              <Input value={name()} onInput={event => setName(event.currentTarget.value)} placeholder="Morning reading" required disabled={props.state === "saving"} aria-invalid={props.state === "invalid" ? "true" : undefined} />
            </label>
            {props.state === "invalid" && <p role="alert" class="text-xs text-destructive">A board name is required.</p>}
            <DropdownMenu>
              <DropdownMenuTrigger as={Button} variant="ghost" size="sm" disabled={props.state === "saving"}>Use a template</DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuItem onSelect={() => setName("Morning reading")}>Morning reading</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setName("Design notes")}>Design notes</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <div class="flex justify-end gap-2">
              <DialogClose as={Button} variant="ghost" disabled={props.state === "saving"}>Cancel</DialogClose>
              <Button type="submit" disabled={!name().trim() || props.state === "saving"}>{props.state === "saving" ? "Creating…" : "Create"}</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
      {props.state === "closed" && <output class="block text-xs text-muted-foreground">{saved() ? `Created: ${saved()}` : "No board created"}</output>}
    </div>
  )
}
export function Dialogs() {
  return (
    <div class="space-y-6">
      <State title="Closed · try opening and closing"><DialogExample state="closed" /></State>
      <StateGrid wide><For each={["empty", "filled", "invalid", "saving"] as const}>{state => <StateFrame state={`dialog-${state}`} title={`${state} dialog`} height={400} />}</For></StateGrid>
    </div>
  )
}

export function MenuExample(props: { state: "closed" | "checked" | "unchecked" | "submenu" }) {
  const [action, setAction] = createSignal("No action selected")
  const [history, setHistory] = createSignal(() => props.state !== "unchecked")
  const [order, setOrder] = createSignal(() => props.state === "submenu" ? "oldest" : "latest")
  return (
    <div class={["space-y-4", props.state !== "closed" && "p-4"]}>
      <DropdownMenu open={props.state === "closed" ? undefined : true}>
        <DropdownMenuTrigger as={Button} variant="secondary">Collection menu</DropdownMenuTrigger>
        <DropdownMenuContent onOpenAutoFocus={(event) => {
          if (props.state !== "closed") event.preventDefault()
        }}
        >
          <DropdownMenuGroup>
            <DropdownMenuLabel>Collection</DropdownMenuLabel>
            <DropdownMenuItem onSelect={() => setAction("Refreshed")}>Refresh</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setAction("Marked as read")}>Mark as read</DropdownMenuItem>
            <DropdownMenuItem disabled>Unavailable action</DropdownMenuItem>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuCheckboxItem checked={history()} onCheckedChange={setHistory}>Retain history</DropdownMenuCheckboxItem>
          <DropdownMenuSub open={props.state === "submenu" ? true : undefined}>
            <DropdownMenuSubTrigger>Item order</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuRadioGroup value={order()} onValueChange={setOrder}>
                <DropdownMenuRadioItem value="latest">Latest first</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="oldest">Oldest first</DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => setAction("Removed sample collection")}>Remove collection</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {props.state === "closed" && (
        <output class="block text-xs text-muted-foreground">
          {action()}
          {" "}
          · History:
          {" "}
          {history() ? "on" : "off"}
          {" "}
          ·
          {" "}
          {order()}
        </output>
      )}
    </div>
  )
}
export function Menus() {
  return (
    <div class="space-y-6">
      <State title="Closed · interactive"><MenuExample state="closed" /></State>
      <StateGrid wide><For each={["checked", "unchecked", "submenu"] as const}>{state => <StateFrame state={`menu-${state}`} title={state === "submenu" ? "Submenu · radio selection" : state === "checked" ? "Checked" : "Unchecked"} height={320} />}</For></StateGrid>
    </div>
  )
}

export function HoverExample(props: { placement: "top" | "right" | "bottom" | "left" }) {
  const [open, setOpen] = createSignal(false)
  let root: HTMLDivElement | undefined
  initializeState(() => root, () => setOpen(true))
  return (
    <div ref={root} class={["flex min-h-dvh p-4", props.placement === "top" ? "items-end justify-center" : props.placement === "bottom" ? "items-start justify-center" : props.placement === "right" ? "items-center justify-start" : "items-center justify-end"]}>
      <HoverCard open={open()} placement={props.placement} gutter={6}>
        <HoverCardTrigger as={Button} variant="secondary">{props.placement}</HoverCardTrigger>
        <HoverCardContent>
          <h3 class="font-medium">Morning reading</h3>
          <p class="text-muted-foreground">A preview of the sources in your collection.</p>
          <Button size="sm" variant="secondary">Open collection</Button>
        </HoverCardContent>
      </HoverCard>
    </div>
  )
}
export function HoverPreviews() {
  const [open, setOpen] = createSignal(false)
  return (
    <div class="space-y-6">
      <StateGrid wide><For each={["top", "right", "bottom", "left"] as const}>{placement => <StateFrame state={`hover-${placement}`} title={`${placement} · open`} height={250} />}</For></StateGrid>
      <State title="Closed · interactive pointer travel">
        <div class="flex flex-wrap items-center gap-3">
          <Button variant="secondary" aria-pressed={open() ? "true" : "false"} onClick={() => setOpen(value => !value)}>Toggle preview</Button>
          <HoverCard open={open()} onOpenChange={setOpen} placement="bottom-start">
            <HoverCardTrigger as={Button} variant="ghost">Preview anchor</HoverCardTrigger>
            <HoverCardContent>
              <h3 class="font-medium">A retained surface</h3>
              <p class="text-muted-foreground">Close and reopen to inspect interrupted motion.</p>
              <Button size="sm" onClick={() => setOpen(false)}>Close preview</Button>
            </HoverCardContent>
          </HoverCard>
        </div>
      </State>
    </div>
  )
}
