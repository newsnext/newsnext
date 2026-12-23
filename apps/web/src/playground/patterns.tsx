import { Button, buttonClassName } from "@newsnext/ui/components/button"
import { Command, CommandDialogContent, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandPanel, CommandPreview, createCommandSelection } from "@newsnext/ui/components/command"
import { Dialog, DialogTrigger } from "@newsnext/ui/components/dialog"
import { FlipAnimate } from "@newsnext/ui/components/flip-animate"
import { Input } from "@newsnext/ui/components/input"
import { SquircleBox } from "@newsnext/ui/components/squircle"
import { Switch } from "@newsnext/ui/components/switch"
import { createSignal, createUniqueId, For, untrack } from "solid-js"
import { ConfigSection } from "@/components/common/config-section"
import { ConfirmDestructiveButton } from "@/components/common/confirm-destructive-button"
import { PhTrashDuotone } from "@/components/icons/ph"
import { initializeState, Section, State, StateGrid } from "./section"

function CommandSample(props: { query: string }) {
  const query = untrack(() => props.query)
  let root: HTMLDivElement | undefined
  const [selected, setSelected] = createSignal("No command selected")
  initializeState(() => root, (element) => {
    const input = element.querySelector<HTMLInputElement>("input")!
    input.value = query
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
  return (
    <div ref={root} class="space-y-3">
      <div class="overflow-hidden curve-panel border border-border/50">
        <Command>
          <CommandInput aria-label="Find a command" placeholder="Find a board or action…" />
          <CommandList>
            <CommandEmpty>No results found.</CommandEmpty>
            <CommandGroup heading="Boards"><For each={["Morning reading", "Design notes", "Science"]}>{name => <CommandItem value={name} onSelect={() => setSelected(name)}>{name}</CommandItem>}</For></CommandGroup>
            <CommandGroup heading="Actions">
              <CommandItem value="refresh" onSelect={() => setSelected("Refreshed all sources")}>Refresh all sources</CommandItem>
              <CommandItem value="export" disabled>Export unavailable</CommandItem>
            </CommandGroup>
          </CommandList>
        </Command>
      </div>
      <output class="block text-xs text-muted-foreground">{selected()}</output>
    </div>
  )
}
export function Commands() {
  const { selected, track } = createCommandSelection<string>()
  return (
    <StateGrid>
      <State title="Default · grouped and disabled items"><CommandSample query="" /></State>
      <State title="Filtered result"><CommandSample query="Design" /></State>
      <State title="No results"><CommandSample query="No matching command" /></State>
      <State title="Command dialog with preview">
        <Dialog>
          <DialogTrigger class={buttonClassName({ variant: "secondary" })}>Find a note</DialogTrigger>
          <CommandDialogContent title="Notes">
            <CommandPanel label="Find a note" empty="No matching notes" highlightOnHover={false}>
              <CommandGroup heading="Recent">
                <CommandItem value="groceries" onHighlightChange={track("Apples, oats, milk and coffee.")}>Groceries</CommandItem>
                <CommandItem value="travel" onHighlightChange={track("Train to Kyoto at 9:30 on Friday.")}>Travel plans</CommandItem>
              </CommandGroup>
            </CommandPanel>
            <CommandPreview label="Note"><p class="p-4">{selected()}</p></CommandPreview>
          </CommandDialogContent>
        </Dialog>
      </State>
    </StateGrid>
  )
}

function FlipSample(props: { axis: "x" | "y", back: boolean }) {
  const [flipped, setFlipped] = createSignal(() => props.back)
  return (
    <div class="space-y-4">
      <Button variant="secondary" size="sm" onClick={() => setFlipped(value => !value)}>Flip card</Button>
      <div class="h-60 w-full">
        <FlipAnimate
          rotate={props.axis}
          flipped={flipped()}
          front={(
            <SquircleBox radius="shell" class="flex size-full flex-col items-center justify-center gap-4 bg-theme-400/30">
              <h3 class="text-lg font-medium">Morning reading</h3>
              <Button onClick={() => setFlipped(true)}>Edit collection</Button>
            </SquircleBox>
          )}
          back={(
            <SquircleBox radius="shell" class="flex size-full flex-col gap-4 bg-muted p-6">
              <label class="grid gap-2 text-sm">
                Collection name
                <Input defaultValue="Morning reading" />
              </label>
              <Button onClick={() => setFlipped(false)}>Back to content</Button>
            </SquircleBox>
          )}
        />
      </div>
    </div>
  )
}
export function Flips() {
  return <StateGrid><For each={["y", "x"] as const}>{axis => <For each={[false, true]}>{back => <State title={`${axis} axis · ${back ? "back" : "front"}`}><FlipSample axis={axis} back={back} /></State>}</For>}</For></StateGrid>
}

function ConfirmationSample(props: { state: "idle" | "armed" | "pending" | "disabled", icon?: boolean }) {
  const state = untrack(() => props.state)
  let root: HTMLDivElement | undefined
  const [pending, setPending] = createSignal(false)
  const [removed, setRemoved] = createSignal(0)
  if (state === "armed" || state === "pending")
    initializeState(() => root, element => element.querySelector<HTMLButtonElement>("button")!.click())
  const onArm = () => {
    if (state === "pending") setPending(true)
  }
  const onConfirm = () => {
    setRemoved(value => value + 1)
  }
  return (
    <div ref={root} class="space-y-3">
      {props.icon ? <ConfirmDestructiveButton appearance="icon-expand" icon={<PhTrashDuotone />} label="Delete sample" confirmLabel="Delete" pendingLabel="Wait…" disabled={state === "disabled"} pending={pending()} onArm={onArm} onConfirm={onConfirm} /> : <ConfirmDestructiveButton label="Remove sample" confirmLabel="Confirm removal" pendingLabel="Removing…" disabled={state === "disabled"} pending={pending()} onArm={onArm} onConfirm={onConfirm} />}
      <output class="block text-xs text-muted-foreground">
        {removed()}
        {" "}
        removed
      </output>
    </div>
  )
}
export function Confirmations() {
  return <div class="space-y-6"><For each={[false, true]}>{icon => <Section title={icon ? "Expanding icon" : "Text confirmation"}><div class="grid grid-cols-1 gap-6 sm:grid-cols-2 xl:grid-cols-4"><For each={["idle", "armed", "pending", "disabled"] as const}>{state => <State title={state}><ConfirmationSample state={state} icon={icon} /></State>}</For></div></Section>}</For></div>
}

function SettingsSample(props: { enabled: boolean }) {
  const id = createUniqueId()
  const [name, setName] = createSignal("Morning reading")
  const [enabled, setEnabled] = createSignal(() => props.enabled)
  return (
    <div class="space-y-6">
      <ConfigSection title="Board name" variant="field" for={id}><Input id={id} value={name()} onInput={event => setName(event.currentTarget.value)} /></ConfigSection>
      <ConfigSection title="Collection" variant="group">
        <div class="flex items-center justify-between gap-4">
          <span class="text-sm">Automatic collection</span>
          <Switch checked={enabled()} onCheckedChange={setEnabled} aria-label="Automatic collection" />
        </div>
        <p class="text-xs text-muted-foreground">{enabled() ? "Collect updates in the background" : "Collection is paused"}</p>
      </ConfigSection>
      <ConfigSection title="Reading preferences" surface={false}>
        <p class="px-(--inset-panel) text-sm text-muted-foreground">
          {name() || "Untitled"}
          {" "}
          ·
          {" "}
          {enabled() ? "Automatic updates" : "Manual updates"}
        </p>
      </ConfigSection>
    </div>
  )
}
export function SettingsSections() {
  return (
    <StateGrid>
      <State title="Enabled"><SettingsSample enabled /></State>
      <State title="Paused"><SettingsSample enabled={false} /></State>
    </StateGrid>
  )
}
