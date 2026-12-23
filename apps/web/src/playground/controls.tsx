import { Button } from "@newsnext/ui/components/button"
import { Checkbox } from "@newsnext/ui/components/checkbox"
import { PhCheckIcon, PhMagnifyingGlassIcon } from "@newsnext/ui/components/icons"
import { Input } from "@newsnext/ui/components/input"
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput, InputGroupText, InputGroupTextarea } from "@newsnext/ui/components/input-group"
import { RadioGroup, RadioGroupItem } from "@newsnext/ui/components/radio-group"
import { Select, SelectContent, SelectTrigger, SelectValue } from "@newsnext/ui/components/select"
import { Switch } from "@newsnext/ui/components/switch"
import { VirtualList } from "@newsnext/ui/components/virtual-list"
import { createMemo, createSignal, For, untrack } from "solid-js"
import { Section, State, StateGrid } from "./section"
import { StateFrame } from "./state-frame"

function NoteSample(props: { filled?: boolean }) {
  const [draft, setDraft] = createSignal<string>(() => props.filled ? "Keep related sources together." : "")
  const [submitted, setSubmitted] = createSignal("")
  return (
    <div class="space-y-3">
      <InputGroup>
        <InputGroupTextarea aria-label="Quick note" placeholder="Write a note…" value={draft()} onInput={event => setDraft(event.currentTarget.value)} />
        <InputGroupAddon align="block-end" class="justify-between">
          <InputGroupText>
            {draft().length}
            {" "}
            characters
          </InputGroupText>
          <InputGroupButton
            variant="default"
            disabled={!draft().trim()}
            onClick={() => {
              setSubmitted(draft())
              setDraft("")
            }}
          >
            Save note
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
      <output class="block text-xs text-muted-foreground">{submitted() || "No note saved"}</output>
    </div>
  )
}

export function InputGroups() {
  return (
    <div class="space-y-6">
      <Section title="Search states">
        <StateGrid>
          <For each={["Empty", "Filled", "Invalid", "Disabled"]}>
            {state => (
              <State title={state}>
                <InputGroup>
                  <InputGroupAddon><PhMagnifyingGlassIcon /></InputGroupAddon>
                  <InputGroupInput aria-label={`${state} search`} placeholder="Search sources…" defaultValue={state === "Empty" ? "" : "Design"} aria-invalid={state === "Invalid" ? "true" : undefined} disabled={state === "Disabled"} />
                  <InputGroupAddon align="inline-end"><InputGroupButton disabled={state === "Disabled"}>Search</InputGroupButton></InputGroupAddon>
                </InputGroup>
              </State>
            )}
          </For>
        </StateGrid>
      </Section>
      <Section title="Inline addons">
        <StateGrid>
          <State title="URL">
            <InputGroup>
              <InputGroupAddon><InputGroupText>https://</InputGroupText></InputGroupAddon>
              <InputGroupInput aria-label="Website host" placeholder="example.com" />
            </InputGroup>
          </State>
          <State title="Number">
            <InputGroup>
              <InputGroupInput aria-label="Collection interval" type="number" min={1} defaultValue={5} />
              <InputGroupAddon align="inline-end"><InputGroupText>minutes</InputGroupText></InputGroupAddon>
            </InputGroup>
          </State>
        </StateGrid>
      </Section>
      <Section title="Multiline composition">
        <StateGrid>
          <State title="Empty · action disabled"><NoteSample /></State>
          <State title="Filled · action enabled"><NoteSample filled /></State>
        </StateGrid>
      </Section>
    </div>
  )
}

export function SelectionControls() {
  return (
    <div class="space-y-6">
      <Section title="Checkbox states">
        <div class="grid grid-cols-2 gap-6 sm:grid-cols-3">
          <For each={["Unchecked", "Checked", "Indeterminate", "Invalid", "Disabled unchecked", "Disabled checked"]}>{state => <State title={state}><Checkbox aria-label={state} defaultChecked={state === "Indeterminate" ? "indeterminate" : state === "Checked" || state === "Disabled checked"} disabled={state.startsWith("Disabled")} aria-invalid={state === "Invalid" ? "true" : undefined} /></State>}</For>
        </div>
      </Section>
      <Section title="Switch states and sizes">
        <StateGrid>
          <For each={["default", "sm"] as const}>
            {size => (
              <Section title={size}>
                <div class="grid grid-cols-2 gap-6">
                  <For each={["Off", "On", "Disabled off", "Disabled on"]}>{state => <State title={state}><Switch size={size} aria-label={`${size} ${state}`} defaultChecked={state === "On" || state === "Disabled on"} disabled={state.startsWith("Disabled")} /></State>}</For>
                </div>
              </Section>
            )}
          </For>
        </StateGrid>
      </Section>
      <Section title="Radio states">
        <StateGrid>
          <For each={["latest", "oldest", "unavailable"]}>
            {selected => (
              <State title={selected === "unavailable" ? "Disabled selected" : `${selected} selected`}>
                <RadioGroup defaultValue={selected} aria-label={`${selected} reading order`}>
                  <For each={["latest", "oldest", "unavailable"]}>
                    {value => (
                      <label class="mb-3 flex w-fit items-center gap-3 text-sm">
                        <RadioGroupItem value={value} disabled={value === "unavailable"} aria-label={value} />
                        <span>{value}</span>
                      </label>
                    )}
                  </For>
                </RadioGroup>
              </State>
            )}
          </For>
        </StateGrid>
      </Section>
      <Section title="Segmented selection">
        <StateGrid>
          <For each={["latest", "oldest"]}>
            {selected => (
              <State title={`${selected} selected`}>
                <RadioGroup variant="segmented" defaultValue={selected} aria-label={`${selected} segmented order`}>
                  <RadioGroupItem value="latest">Latest</RadioGroupItem>
                  <RadioGroupItem value="oldest">Oldest</RadioGroupItem>
                  <RadioGroupItem value="unavailable" disabled>Disabled</RadioGroupItem>
                </RadioGroup>
              </State>
            )}
          </For>
        </StateGrid>
      </Section>
    </div>
  )
}

const orderOptions = [{ value: "latest", label: "Latest first" }, { value: "oldest", label: "Oldest first" }, { value: "unavailable", label: "Unavailable option", disabled: true }]
export function OpenSelect(props: { inline?: boolean }) {
  return (
    <div class="p-4">
      <Select defaultOpen defaultValue="latest" variant={props.inline ? "inline" : "default"} alignItemWithTrigger={false} options={orderOptions}>
        <SelectTrigger aria-label="Open order"><SelectValue /></SelectTrigger>
        <SelectContent />
      </Select>
    </div>
  )
}

export function Selects() {
  return (
    <div class="space-y-6">
      <Section title="Trigger states">
        <StateGrid>
          <For each={["Placeholder", "Selected", "Invalid", "Disabled empty", "Disabled selected"]}>
            {state => (
              <State title={state}>
                <Select defaultValue={state === "Placeholder" || state === "Disabled empty" ? undefined : "latest"} disabled={state.startsWith("Disabled")} options={orderOptions}>
                  <SelectTrigger aria-label={`${state} order`} aria-invalid={state === "Invalid" ? "true" : undefined}><SelectValue placeholder="Choose an order" /></SelectTrigger>
                  <SelectContent />
                </Select>
              </State>
            )}
          </For>
        </StateGrid>
      </Section>
      <Section title="Compact and inline">
        <StateGrid>
          <For each={["sm", "inline"] as const}>
            {variant => (
              <State title={variant}>
                <Select defaultValue="oldest" variant={variant === "inline" ? "inline" : "default"} options={orderOptions}>
                  <SelectTrigger size="sm" aria-label={`${variant} order`}><SelectValue /></SelectTrigger>
                  <SelectContent />
                </Select>
              </State>
            )}
          </For>
        </StateGrid>
      </Section>
      <Section title="Open option lists">
        <StateGrid>
          <StateFrame state="select-default" title="Default · selected and disabled options" height={180} />
          <StateFrame state="select-inline" title="Inline" height={180} />
        </StateGrid>
      </Section>
      <Section title="Scrollable options" surface>
        <Select options={Array.from({ length: 40 }, (_, index) => ({ value: String(index), label: `Source ${index + 1}` }))}>
          <SelectTrigger aria-label="Choose source"><SelectValue placeholder="Choose a source" /></SelectTrigger>
          <SelectContent class="max-h-56" />
        </Select>
      </Section>
    </div>
  )
}

const listItems = Array.from({ length: 500 }, (_, index) => ({ id: index, title: `Saved article ${index + 1}` }))
function ListSample(props: { query?: string, selected?: number, reversed?: boolean }) {
  const [query, setQuery] = createSignal(() => props.query ?? "")
  const [reversed, setReversed] = createSignal(() => props.reversed ?? false)
  const [selected, setSelected] = createSignal<number | null>(untrack(() => props.selected ?? null))
  const [scroller, setScroller] = createSignal<HTMLDivElement | null>(null)
  const items = createMemo(() => {
    const filtered = listItems.filter(item => item.title.toLowerCase().includes(query().toLowerCase()))
    return reversed() ? filtered.toReversed() : filtered
  })
  return (
    <div class="space-y-3">
      <div class="flex flex-wrap gap-2">
        <Input aria-label="Filter articles" placeholder="Filter 500 articles…" value={query()} onInput={event => setQuery(event.currentTarget.value)} />
        <Button variant="secondary" size="sm" onClick={() => setReversed(value => !value)}>Reverse order</Button>
      </div>
      <div ref={setScroller} tabindex={0} aria-label="Saved articles" class="h-64 overflow-y-auto curve-popup border border-border/50 outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
        <VirtualList
          items={items()}
          scrollElement={scroller()}
          getItemKey={item => item.id}
          estimateSize={52}
          renderItem={item => (
            <button type="button" aria-pressed={selected() === item().id ? "true" : "false"} class="flex h-13 w-full items-center justify-between gap-3 px-4 text-left text-sm outline-none hover:bg-muted focus-visible:bg-muted aria-pressed:bg-muted" onClick={() => setSelected(item().id)}>
              <span>{item().title}</span>
              {selected() === item().id && <PhCheckIcon class="size-4" />}
            </button>
          )}
        />
        {!items().length && <p class="p-6 text-sm text-muted-foreground">No matching articles.</p>}
      </div>
      <output class="block text-xs text-muted-foreground">
        {items().length}
        {" "}
        articles ·
        {" "}
        {selected() === null ? "No selection" : `Selected article ${selected()! + 1}`}
      </output>
    </div>
  )
}
export function Lists() {
  return (
    <StateGrid>
      <State title="500 items"><ListSample /></State>
      <State title="Filtered"><ListSample query="500" /></State>
      <State title="Selected and reversed"><ListSample reversed selected={499} /></State>
      <State title="Empty result"><ListSample query="No matching title" /></State>
    </StateGrid>
  )
}
