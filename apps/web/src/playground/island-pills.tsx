import type { Color } from "@newsnext/shared/types"
import { Button } from "@newsnext/ui/components/button"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@newsnext/ui/components/command"
import { ContentDialogContent, Dialog, DialogDescription, DialogTitle } from "@newsnext/ui/components/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@newsnext/ui/components/dropdown-menu"
import { DynamicIsland } from "@newsnext/ui/components/dynamic-island"
import { PillGroup, PillGroupIndicator, pillGroupItemClassName } from "@newsnext/ui/components/pill-group"
import { ThemeSelector } from "@newsnext/ui/components/theme-selector"
import { cn } from "@newsnext/ui/lib/utils"
import { motionValue } from "motion"
import { createSignal, For, onSettled, untrack, useContext } from "solid-js"
import { DateTime } from "@/components/header/date-time"
import { TitleIslandProgress } from "@/components/header/title-island/progress"
import { PhCircleDashed, PhFileArrowUp, PhGear, PhMagnifyingGlass, PhPlusCircle } from "@/components/icons/ph"
import { useI18n } from "@/hooks/use-i18n"
import { SETTINGS_TABS } from "@/lib/settings/tabs"
import { PreviewThemeContext } from "./context"
import { initializeState, Section, State, StateGrid } from "./section"
import { StateFrame } from "./state-frame"

type PreviewState = "default" | "hover" | "focus" | "disabled"
const boardNames = ["AI", "Combined", "Test"]

function SearchPill(props: { state?: PreviewState, open?: boolean }) {
  const [open, setOpen] = createSignal(false)
  return (
    <>
      <Button variant="ghost" size="icon" class="island-pill size-10" aria-label="Search" data-preview-state={props.state} disabled={props.state === "disabled"} onClick={() => setOpen(true)}><PhMagnifyingGlass class="size-5" /></Button>
      <Dialog open={props.open ?? open()} onOpenChange={setOpen}>
        <ContentDialogContent class="sm:max-w-md" surfaceClassName="p-0" onOpenAutoFocus={event => props.open && event.preventDefault()}>
          <DialogTitle class="sr-only">Search boards</DialogTitle>
          <DialogDescription class="sr-only">Find a sample board.</DialogDescription>
          <Command>
            <CommandInput placeholder="Find a board…" aria-label="Find a board" />
            <CommandList>
              <CommandEmpty>No matching boards.</CommandEmpty>
              <CommandGroup heading="Boards"><For each={boardNames}>{name => <CommandItem value={name} onSelect={() => setOpen(false)}>{name}</CommandItem>}</For></CommandGroup>
            </CommandList>
          </Command>
        </ContentDialogContent>
      </Dialog>
    </>
  )
}

function SettingsPill(props: { state?: Exclude<PreviewState, "disabled">, open?: boolean }) {
  const i18n = useI18n()
  return (
    <DropdownMenu placement="bottom-end" open={props.open}>
      <DropdownMenuTrigger
        class="island-pill flex size-10 shrink-0 items-center justify-center rounded-full bg-linear-to-br from-theme-400 to-theme-600 text-primary-foreground outline-none transition-[background-color,box-shadow] motion-reduce:transition-none hover:from-theme-500 hover:to-theme-700 focus-visible:ring-2 focus-visible:ring-theme-400 focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        aria-label={i18n.t("settings")}
        data-preview-state={props.state}
      >
        <PhGear class="size-5 shrink-0" />
      </DropdownMenuTrigger>
      <DropdownMenuContent onOpenAutoFocus={event => props.open && event.preventDefault()}>
        <For each={SETTINGS_TABS}>{tab => <DropdownMenuItem>{i18n.t(tab.labelKey)}</DropdownMenuItem>}</For>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function BoardPill(props: { selected?: string, overflow?: boolean, importing?: boolean, open?: boolean }) {
  const [selected, setSelected] = createSignal(() => props.selected ?? "AI")
  const names = () => props.overflow ? [...boardNames, "Design notes", "Science", "Reading list"] : boardNames
  return (
    <PillGroup indicator={false} class="max-w-full min-w-0 overflow-hidden">
      <div class="relative isolate -m-1 flex min-w-0 items-center gap-1 overflow-x-auto p-1 scrollbar-hidden">
        <PillGroupIndicator />
        <For each={names()}>{name => <Button variant="ghost" size="sm" aria-current={selected() === name ? "page" : undefined} onClick={() => setSelected(name)} class={cn(pillGroupItemClassName({ active: selected() === name }), "h-auto shrink-0 focus-visible:ring-3 focus-visible:ring-ring/50")}><span class="block max-w-8 truncate sm:max-w-16" title={name}>{name}</span></Button>}</For>
      </div>
      <DropdownMenu placement="bottom-end" open={props.open}>
        <DropdownMenuTrigger as={Button} variant="ghost" size="icon" class="size-8 shrink-0 text-muted-foreground enabled:hover:bg-foreground/5" aria-label="Create board" disabled={props.importing}>
          {props.importing ? <PhCircleDashed class="animate-spin" /> : <PhPlusCircle />}
        </DropdownMenuTrigger>
        <DropdownMenuContent class="w-60" onOpenAutoFocus={event => props.open && event.preventDefault()}>
          <DropdownMenuItem>
            <PhPlusCircle />
            Create board
          </DropdownMenuItem>
          <DropdownMenuItem>
            <PhFileArrowUp />
            Import OPML
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </PillGroup>
  )
}

function ClockPill(props: { state?: PreviewState }) {
  let root: HTMLDivElement | undefined
  const state = untrack(() => props.state ?? "default")
  initializeState(() => root, element => element.querySelector(".island-pill")?.setAttribute("data-preview-state", state))
  return <div ref={root} class="w-fit"><DateTime /></div>
}

export function TitleIslandSample(props: { expanded?: boolean, header?: boolean, scrolled?: boolean }) {
  const theme = useContext(PreviewThemeContext)
  const scrolled = untrack(() => props.scrolled ?? false)
  const [color, setColor] = createSignal<Color>(() => theme.color)
  const [expanded, setExpanded] = createSignal(false)
  const [atTop, setAtTop] = createSignal(!scrolled)
  const opacity = motionValue(scrolled ? 1 : 0)
  const progress = motionValue(scrolled ? 0.65 : 0)
  onSettled(() => () => {
    opacity.destroy()
    progress.destroy()
  })
  return (
    <div class={[props.header ? "h-11 w-37.5 shrink-0" : "relative h-40", color()]}>
      <DynamicIsland expanded={props.expanded ?? expanded()} onChange={small => setExpanded(!small)} blockOutsideInteraction={false} wrapperClassName="absolute" top={props.header ? 26 : 20} smallWidth={150} smallHeight={40} largeWidth={270} largeHeight={110} initialAnimation={false}>
        {small => small
          ? (
              <TitleIslandProgress
                isAtTop={atTop()}
                isNextLayer={false}
                themeColor={color()}
                opacity={opacity}
                scrollYProgress={progress}
                handleScrollToTop={(event) => {
                  event.stopPropagation()
                  setAtTop(true)
                  opacity.set(0)
                  progress.set(0)
                }}
              />
            )
          : <div class="size-full p-3"><ThemeSelector value={color()} onValueChange={setColor} /></div>}
      </DynamicIsland>
    </div>
  )
}

function HeaderPillSample(props: { expanded?: boolean }) {
  return (
    <header class="pointer-events-none relative px-4 py-6">
      <div class="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] grid-rows-[2.75rem_auto] items-center gap-2 md:h-11 md:grid-rows-1">
        <div class="col-span-3 row-start-2 flex min-w-0 justify-center md:col-span-1 md:col-start-1 md:row-start-1 md:justify-end md:pr-12"><BoardPill /></div>
        <div class="col-start-1 row-start-1 justify-self-end"><SearchPill /></div>
        <div class="col-start-2 row-start-1"><TitleIslandSample header expanded={props.expanded} /></div>
        <div class="col-start-3 row-start-1 flex min-w-0 items-center justify-start gap-2">
          <DateTime class="max-md:hidden" />
          <SettingsPill />
        </div>
      </div>
    </header>
  )
}

export function IslandPillFrame(props: { state: "settings" | "board" | "search" | "header" | "header-expanded" }) {
  return (
    <div class={props.state.startsWith("header") ? "min-h-48" : "flex justify-center p-4"}>
      {props.state === "settings" ? <SettingsPill open /> : props.state === "board" ? <BoardPill open /> : props.state === "search" ? <SearchPill open /> : <HeaderPillSample expanded={props.state === "header-expanded" ? true : undefined} />}
    </div>
  )
}

export function IslandPills() {
  return (
    <div class="space-y-6">
      <Section title="Header composition">
        <State title="Collapsed · interactive"><div class="min-h-28"><HeaderPillSample /></div></State>
        <State title="Expanded"><div class="min-h-40"><HeaderPillSample expanded /></div></State>
      </Section>
      <Section title="island-pill material">
        <StateGrid>
          <For each={["default", "hover", "focus"] as const}>{state => <State title={state}><button type="button" class="island-pill px-4 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-theme-400" data-preview-state={state}>Morning reading</button></State>}</For>
        </StateGrid>
      </Section>
      <Section title="Backdrop comparison">
        <StateGrid>
          <For each={["Neutral", "Theme wash", "Over content"]}>
            {backdrop => (
              <State title={backdrop}>
                <div class={["relative grid h-28 place-items-center overflow-hidden rounded-2xl", backdrop === "Neutral" ? "bg-foreground/5" : backdrop === "Theme wash" ? "bg-theme-400/25" : "bg-[linear-gradient(135deg,var(--color-theme-400),var(--background)_55%,var(--color-theme-600))]"]}>
                  {backdrop === "Over content" && (
                    <div aria-hidden="true" class="absolute inset-3 grid grid-cols-3 gap-3 text-xs text-foreground/60">
                      <div class="rounded-xl bg-background/30 p-2">Design</div>
                      <div class="rounded-xl bg-background/30 p-2">Science</div>
                      <div class="rounded-xl bg-background/30 p-2">Reading</div>
                    </div>
                  )}
                  <button type="button" class="island-pill relative px-4 text-sm font-medium">Morning reading</button>
                </div>
              </State>
            )}
          </For>
        </StateGrid>
      </Section>
      <Section title="Board navigation">
        <StateGrid>
          <For each={boardNames}>{name => <State title={`${name} selected`}><BoardPill selected={name} /></State>}</For>
          <State title="Overflow"><BoardPill overflow /></State>
          <State title="Importing · disabled action"><BoardPill importing /></State>
          <StateFrame state="pill-board-menu" title="Create menu open" height={180} />
        </StateGrid>
      </Section>
      <Section title="Search and settings controls">
        <StateGrid>
          <For each={["default", "hover", "focus", "disabled"] as const}>{state => <State title={`Search · ${state}`}><SearchPill state={state} /></State>}</For>
          <For each={["default", "hover", "focus"] as const}>{state => <State title={`Settings · ${state}`}><SettingsPill state={state} /></State>}</For>
          <StateFrame state="pill-settings-menu" title="Settings menu open" height={280} />
          <StateFrame state="pill-search" title="Search open" height={320} />
        </StateGrid>
      </Section>
      <Section title="Clock and title">
        <StateGrid>
          <State title="Live clock"><ClockPill /></State>
          <State title="Clock · hover"><ClockPill state="hover" /></State>
          <State title="Title · collapsed"><TitleIslandSample expanded={false} /></State>
          <State title="Title · scroll progress"><TitleIslandSample expanded={false} scrolled /></State>
          <State title="Title · expanded"><TitleIslandSample expanded /></State>
        </StateGrid>
      </Section>
      <Section title="Narrow header">
        <div class="grid gap-6 sm:grid-cols-2">
          <StateFrame state="pill-header" title="Collapsed · narrow viewport" height={200} />
          <StateFrame state="pill-header-expanded" title="Expanded · narrow viewport" height={200} />
        </div>
      </Section>
    </div>
  )
}
