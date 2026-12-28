import type { Color } from "@newsnext/shared/theme"
import type { JSX } from "@solidjs/web"
import { COLORS, SPACING } from "@newsnext/shared/theme"
import { Button } from "@newsnext/ui/components/button"
import { CardPanel, CardShell } from "@newsnext/ui/components/card-shell"
import { PhCheckIcon } from "@newsnext/ui/components/icons"
import { Input } from "@newsnext/ui/components/input"
import { PopupViewport } from "@newsnext/ui/components/popup-viewport"
import { SquircleBox } from "@newsnext/ui/components/squircle"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@newsnext/ui/components/tabs"
import { Textarea } from "@newsnext/ui/components/textarea"
import { ThemeSelector } from "@newsnext/ui/components/theme-selector"
import { squircleClasses } from "@newsnext/ui/lib/squircle"
import { createSignal, For } from "solid-js"
import { MarkdownPreview } from "@/components/preview/item-preview"
import { InputGroups, Lists, SelectionControls, Selects } from "./controls"
import { IslandPills, TitleIslandSample } from "./island-pills"
import { LiveCardDetailsFixture, LiveCardMediaFixture, LiveCardsFixture, LiveCardStatesFixture, ParametersFixture } from "./live-cards"
import { Avatars, Branding, Images, samplePicture, Surfaces } from "./media"
import { Dialogs, HoverPreviews, Menus } from "./overlays"
import { Commands, Confirmations, Flips, SettingsSections } from "./patterns"
import { RadarFixture } from "./radar"
import { Section, State, StateGrid } from "./section"

function Buttons() {
  const [count, setCount] = createSignal(0)
  const [value, setValue] = createSignal("Morning reading")
  return (
    <div class="space-y-6">
      <Section title="Action hierarchy" surface>
        <div class="flex flex-wrap items-center gap-3">
          <Input aria-label="Preview value" class="w-48" value={value()} onInput={event => setValue(event.currentTarget.value)} />
          <Button onClick={() => setCount(count => count + 1)}>Apply</Button>
          <Button variant="secondary" onClick={() => setCount(count => count + 1)}>Cancel</Button>
          <Button variant="ghost" onClick={() => setCount(count => count + 1)}>More</Button>
        </div>
      </Section>
      <div class="grid gap-5 xl:grid-cols-2">
        <For each={["default", "secondary", "ghost"] as const}>
          {variant => (
            <Section title={variant}>
              <div class="grid grid-cols-2 gap-5 sm:grid-cols-3"><For each={["Default", "Hover", "Focus", "Active", "Disabled", "Invalid"]}>{state => <State title={state}><Button variant={variant} data-preview-state={state.toLowerCase()} disabled={state === "Disabled"} aria-invalid={state === "Invalid" ? "true" : undefined} onClick={() => setCount(value => value + 1)}>Button</Button></State>}</For></div>
            </Section>
          )}
        </For>
      </div>
      <Section title="Sizes"><div class="flex flex-wrap items-end gap-5"><For each={["xs", "sm", "default"] as const}>{size => <State title={size}><Button size={size} onClick={() => setCount(value => value + 1)}>Button</Button></State>}</For></div></Section>
      <Section title="Icon buttons">
        <div class="flex flex-wrap items-end gap-5">
          <State title="Icon"><Button size="icon" variant="secondary" aria-label="Icon button" onClick={() => setCount(value => value + 1)}><PhCheckIcon /></Button></State>
          <State title="With label">
            <Button onClick={() => setCount(value => value + 1)}>
              <PhCheckIcon />
              With icon
            </Button>
          </State>
          <State title="Source theme"><Button tone="theme">Theme button</Button></State>
        </div>
      </Section>
      <output class="block text-xs text-muted-foreground">
        {count()}
        {" "}
        activations
      </output>
    </div>
  )
}

function Forms() {
  const states = ["Empty", "Filled", "Focus", "Invalid", "Disabled", "Read only"]
  return (
    <div class="space-y-6">
      <Section title="Input states">
        <StateGrid>
          <For each={states}>
            {state => (
              <State title={state}>
                <Input aria-label={`${state} input`} placeholder="Board name…" defaultValue={state === "Empty" ? "" : "Morning reading"} data-preview-state={state.toLowerCase()} aria-invalid={state === "Invalid" ? "true" : undefined} disabled={state === "Disabled"} readonly={state === "Read only"} />
                {state === "Invalid" && <p role="alert" class="mt-2 text-xs text-destructive">Choose a unique board name.</p>}
              </State>
            )}
          </For>
        </StateGrid>
      </Section>
      <Section title="Textarea states">
        <StateGrid>
          <For each={states}>
            {state => (
              <State title={state}>
                <Textarea aria-label={`${state} notes`} placeholder="Add a note…" defaultValue={state === "Empty" ? "" : "Keep daily sources together, with room for context."} data-preview-state={state.toLowerCase()} aria-invalid={state === "Invalid" ? "true" : undefined} disabled={state === "Disabled"} readonly={state === "Read only"} />
                {state === "Invalid" && <p role="alert" class="mt-2 text-xs text-destructive">The note is too long.</p>}
              </State>
            )}
          </For>
        </StateGrid>
      </Section>
    </div>
  )
}

function Foundations() {
  return (
    <div class="space-y-5">
      <Section title="Spacing" surface>
        <div class="flex flex-wrap items-end gap-6">
          <For each={[1, 2, 3, 4, 5, 6, 8, 10, 14]}>
            {step => (
              <State title={`${SPACING * step}px`}>
                <div class="h-8 bg-theme-400" style={{ width: `calc(var(--spacing) * ${step})` }} />
              </State>
            )}
          </For>
        </div>
      </Section>
      <Section title="Reading hierarchy" surface>
        <div class="space-y-3 select-text">
          <h3 class="text-2xl font-semibold tracking-tight">Your morning, at a glance</h3>
          <p class="text-base">NewsNext brings your sources together.</p>
          <p class="text-sm text-muted-foreground">Secondary information stays quiet and readable.</p>
          <p class="text-xs text-muted-foreground">Updated just now</p>
        </div>
      </Section>
      <Section title="Semantic colors" surface>
        <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <For each={["background", "foreground", "primary", "secondary", "muted", "accent", "destructive", "border"]}>
            {token => (
              <div class="space-y-2">
                <div class="h-16 curve-popup border border-border/50" style={{ "background-color": `var(--${token})` }} />
                <p class="text-xs text-muted-foreground">{token}</p>
              </div>
            )}
          </For>
        </div>
      </Section>
    </div>
  )
}

function Navigation() {
  return (
    <div class="space-y-6">
      <For each={["default", "line"] as const}>
        {variant => (
          <Section title={`${variant} tabs`}>
            <StateGrid>
              <For each={["now", "next"]}>
                {selected => (
                  <State title={`${selected} selected`}>
                    <Tabs defaultValue={selected}>
                      <TabsList variant={variant} aria-label={`${variant} ${selected} layer`}>
                        <TabsTrigger value="now">Now</TabsTrigger>
                        <TabsTrigger value="next">Next</TabsTrigger>
                        <TabsTrigger value="disabled" disabled>Disabled</TabsTrigger>
                      </TabsList>
                      <TabsContent value="now" class="pt-4 text-sm">Live updates from your sources.</TabsContent>
                      <TabsContent value="next" class="pt-4 text-sm">Widgets for what comes next.</TabsContent>
                    </Tabs>
                  </State>
                )}
              </For>
            </StateGrid>
          </Section>
        )}
      </For>
      <Section title="Vertical tabs">
        <StateGrid>
          <For each={["general", "appearance"]}>
            {selected => (
              <State title={`${selected} selected`}>
                <Tabs defaultValue={selected} orientation="vertical">
                  <TabsList aria-label={`${selected} settings categories`}>
                    <TabsTrigger value="general">General</TabsTrigger>
                    <TabsTrigger value="appearance">Appearance</TabsTrigger>
                  </TabsList>
                  <TabsContent value="general" class="p-3 text-sm">Your reading preferences.</TabsContent>
                  <TabsContent value="appearance" class="p-3 text-sm">Theme and display options.</TabsContent>
                </Tabs>
              </State>
            )}
          </For>
        </StateGrid>
      </Section>
    </div>
  )
}

function Shapes() {
  return (
    <div class="space-y-5">
      <Section title="Nested corners">
        <div class="flex flex-wrap gap-6 text-sm">
          <State title="Shell → panel → row">
            <CardShell class="h-32 w-56" header={<span class="px-(--inset-panel)">Card</span>}>
              <CardPanel>
                <div class="relative flex flex-1 p-(--inset-panel)">
                  <div class="grid flex-1 place-items-center curve-row bg-background">Row</div>
                </div>
              </CardPanel>
            </CardShell>
          </State>
          <State title="Popup → option">
            <div class="w-48 curve-popup popup-elevation">
              <PopupViewport>
                <div class="flex h-(--control-compact) items-center curve-option clip-squircle bg-muted px-2">Selected option</div>
              </PopupViewport>
            </div>
          </State>
        </div>
      </Section>
      <Section title="Squircle radii">
        <div class="flex flex-wrap gap-5">
          <For each={Object.keys(squircleClasses) as (keyof typeof squircleClasses)[]}>
            {radius => (
              <State title={radius}><SquircleBox radius={radius} class="grid size-32 place-content-center bg-theme-400/30 text-sm">{radius}</SquircleBox></State>
            )}
          </For>
        </div>
      </Section>
      <Section title="Rendering paths">
        <div class="flex flex-wrap gap-5">
          <State title="Automatic"><SquircleBox radius="shell" class="grid size-28 place-items-center bg-theme-400/30 text-sm">Automatic</SquircleBox></State>
          <State title="Clip path"><div class="squircle-path [--curve-radius:var(--radius-shell)] grid size-28 place-items-center bg-theme-400/30 text-sm">Clip path</div></State>
          <State title="Border radius"><div class="rounded-shell grid size-28 place-items-center bg-theme-400/30 text-sm">Border radius</div></State>
        </div>
      </Section>
    </div>
  )
}

function Appearance() {
  const [color, setColor] = createSignal<Color>("blue")
  return (
    <div class="space-y-6">
      <Section title="All source colors">
        <StateGrid>
          <For each={COLORS}>
            {color => (
              <State title={color}>
                <div class={["flex flex-wrap gap-3", color]}>
                  <Button tone="theme">Follow source</Button>
                  <Button variant="secondary">View details</Button>
                </div>
              </State>
            )}
          </For>
        </StateGrid>
      </Section>
      <Section title="Interactive theme selector" surface>
        <div class={["space-y-5", color()]}>
          <ThemeSelector value={color()} onValueChange={setColor} />
          <div class="flex justify-center"><Button tone="theme">Selected source color</Button></div>
        </div>
      </Section>
    </div>
  )
}

function Island() {
  return (
    <StateGrid>
      <For each={[false, true]}>
        {expanded => (
          <State title={expanded ? "Expanded" : "Collapsed"}>
            <TitleIslandSample expanded={expanded} />
          </State>
        )}
      </For>
    </StateGrid>
  )
}

function Reading() {
  return <Section title="Article content" surface><div class="max-w-2xl select-text"><MarkdownPreview markdown={`# A quieter way to follow the news\n\nKeep **important sources** together, with enough context to decide what to read next.\n\n## Your daily reading\n\n- Follow a source\n- Collect updates\n  - Keep related topics together\n  - Save articles for later\n- Open an article\n\n> A good preview preserves the original reading hierarchy.\n\nUse \`Feed\` definitions to describe a collection. [Visit NewsNext](https://newsnext.app).\n\n| Collection | Sources |\n| --- | --- |\n| Design | 12 |\n| Science | 8 |\n\n\`\`\`ts\nconst title = "Morning reading"\n\`\`\`\n\n---\n\n![Reading chart](${samplePicture})`} /></div></Section>
}

export const fixtures: { id: string, group: "Basics" | "Patterns" | "LiveCards", title: string, description: string, component: () => JSX.Element }[] = [
  { id: "basics/buttons", group: "Basics", title: "Buttons", description: "Every variant in default, hover, focus, active, disabled and invalid states.", component: Buttons },
  { id: "basics/foundations", group: "Basics", title: "Foundations", description: "Spacing, typography and semantic colors.", component: Foundations },
  { id: "basics/forms", group: "Basics", title: "Forms", description: "Empty, filled, focused, invalid, disabled and read-only fields.", component: Forms },
  { id: "basics/input-groups", group: "Basics", title: "Input groups", description: "Search, URL and multiline inputs with addons and actions.", component: InputGroups },
  { id: "basics/selection", group: "Basics", title: "Selection controls", description: "Checkbox, indeterminate, switch and radio states.", component: SelectionControls },
  { id: "basics/selects", group: "Basics", title: "Selects", description: "Placeholders, inline controls, disabled options and long lists.", component: Selects },
  { id: "basics/navigation", group: "Basics", title: "Navigation", description: "Keyboard accessible tabs and panel switching.", component: Navigation },
  { id: "basics/overlays", group: "Basics", title: "Dialogs", description: "Closed, empty, filled, invalid and saving dialogs shown together.", component: Dialogs },
  { id: "basics/menus", group: "Basics", title: "Menus", description: "Groups, submenus, checkbox and radio menu items.", component: Menus },
  { id: "basics/hover-previews", group: "Basics", title: "Hover previews", description: "Placement, pointer travel and controlled opening.", component: HoverPreviews },
  { id: "basics/avatars", group: "Basics", title: "Avatars", description: "Image fallback, badges, groups and generated source identities.", component: Avatars },
  { id: "basics/surfaces", group: "Basics", title: "Surfaces", description: "Standard, compact and subtle cards with composed slots.", component: Surfaces },
  { id: "basics/images", group: "Basics", title: "Images", description: "Image loading, failure and reserved contain/cover geometry.", component: Images },
  { id: "basics/branding", group: "Basics", title: "Branding and icons", description: "App icons, wordmark and interface icons.", component: Branding },
  { id: "basics/shapes", group: "Basics", title: "Shapes", description: "The shared squircle surface across radius sizes.", component: Shapes },
  { id: "basics/lists", group: "Basics", title: "Virtual lists", description: "500 keyed rows with filtering, reordering and selection.", component: Lists },
  { id: "patterns/appearance", group: "Patterns", title: "Appearance", description: "Source colors and the shared theme selector.", component: Appearance },
  { id: "patterns/island", group: "Patterns", title: "Dynamic Island", description: "Collapsed and expanded states with shared motion.", component: Island },
  { id: "patterns/island-pills", group: "Patterns", title: "Island pills", description: "Shared pill material, hover and focus states across board navigation, search, title, clock and settings controls.", component: IslandPills },
  { id: "patterns/reading", group: "Patterns", title: "Reading", description: "Markdown typography, links and article structure.", component: Reading },
  { id: "patterns/commands", group: "Patterns", title: "Command search", description: "Grouped search results, empty state and keyboard selection.", component: Commands },
  { id: "patterns/flips", group: "Patterns", title: "Card flipping", description: "Front and back faces on both rotation axes, shown together.", component: Flips },
  { id: "patterns/confirmation", group: "Patterns", title: "Confirmation", description: "Text and expanding-icon destructive confirmations.", component: Confirmations },
  { id: "patterns/settings", group: "Patterns", title: "Settings sections", description: "Shared field, group and surface-free settings composition.", component: SettingsSections },
  { id: "patterns/parameters", group: "Patterns", title: "Parameter editing", description: "Read-only, editing, validation, saving and failure states shown together.", component: ParametersFixture },
  { id: "live-cards/content", group: "LiveCards", title: "Card layouts", description: "Ranking, list and timeline layouts displayed side by side.", component: LiveCardsFixture },
  { id: "live-cards/radar", group: "LiveCards", title: "Radar", description: "Adjustable card count, fan navigation, local edits and creation feedback.", component: RadarFixture },
  { id: "live-cards/states", group: "LiveCards", title: "Feed states", description: "Empty, loading, failure, stale content, refresh and login.", component: LiveCardStatesFixture },
  { id: "live-cards/details", group: "LiveCards", title: "Card details", description: "Real front/back flipping with local metadata and parameter edits.", component: LiveCardDetailsFixture },
  { id: "live-cards/media", group: "LiveCards", title: "Articles and media", description: "Authors, statistics, hover previews and the article picture gallery.", component: LiveCardMediaFixture },
]
