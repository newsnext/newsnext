import type { Color } from "@newsnext/shared/theme"
import { COLORS } from "@newsnext/shared/theme"
import { Button } from "@newsnext/ui/components/button"
import { Input } from "@newsnext/ui/components/input"
import { Select, SelectContent, SelectTrigger, SelectValue } from "@newsnext/ui/components/select"
import { createEffect, createMemo, createSignal, For, onSettled, Show } from "solid-js"
import { ItemPreviewProvider } from "@/components/preview/item-preview-provider"
import { I18nRuntimeContext } from "@/lib/i18n"
import { PreviewThemeContext } from "./context"
import { fixtures } from "./fixtures"

const groups = ["Basics", "Patterns", "LiveCards"] as const
type Appearance = "system" | "light" | "dark"

function selectedFixture() {
  return fixtures.find(fixture => fixture.id === location.hash.slice(1)) ?? fixtures[0]!
}

export function Playground() {
  const [selected, setSelected] = createSignal(selectedFixture())
  const [revision, setRevision] = createSignal(0)
  const [search, setSearch] = createSignal("")
  const visibleFixtures = createMemo(() => {
    const query = search().trim().toLowerCase()
    return fixtures.filter(fixture => [fixture.group, fixture.title, fixture.description].some(value => value.toLowerCase().includes(query)))
  })
  const [color, setColor] = createSignal<Color>(COLORS.find(color => document.documentElement.classList.contains(color)) ?? "red")
  const [appearance, setAppearance] = createSignal<Appearance>("system")
  const preference = window.matchMedia("(prefers-color-scheme: dark)")
  const [systemDark, setSystemDark] = createSignal(preference.matches)
  const preview = createMemo(() => ({ fixture: selected(), revision: revision() }))

  onSettled(() => {
    const syncSelection = () => {
      setSelected(selectedFixture())
      window.scrollTo({ top: 0, behavior: "instant" })
    }
    const syncAppearance = () => setSystemDark(preference.matches)
    window.addEventListener("hashchange", syncSelection)
    preference.addEventListener("change", syncAppearance)
    return () => {
      window.removeEventListener("hashchange", syncSelection)
      preference.removeEventListener("change", syncAppearance)
    }
  })
  createEffect(() => [color(), appearance() === "dark" || (appearance() === "system" && systemDark())] as const, ([color, dark]) => {
    const root = document.documentElement
    const originalClass = root.className
    const originalScheme = root.style.colorScheme
    root.classList.remove(...COLORS)
    root.classList.add(color)
    root.classList.toggle("dark", dark)
    root.style.colorScheme = dark ? "dark" : "light"
    return () => {
      root.className = originalClass
      root.style.colorScheme = originalScheme
    }
  })

  return (
    <I18nRuntimeContext value={{ locale: "en", preference: "en" }}>
      <ItemPreviewProvider>
        <div class="min-h-full md:grid md:grid-cols-[15rem_minmax(0,1fr)]">
          <aside class="border-b border-border/50 p-5 md:sticky md:top-0 md:h-dvh md:overflow-y-auto md:border-r md:border-b-0">
            <a href="#basics/buttons" class="text-lg font-semibold tracking-tight">NewsNext Playground</a>
            <Input type="search" class="mt-5" aria-label="Find a preview" placeholder="Find a preview…" value={search()} onInput={event => setSearch(event.currentTarget.value)} />
            <p class="mt-2 px-3 text-xs text-muted-foreground" role="status">
              {visibleFixtures().length}
              {" "}
              of
              {" "}
              {fixtures.length}
              {" "}
              previews
            </p>
            <nav aria-label="Component previews" class="mt-6 flex gap-5 overflow-x-auto md:flex-col md:gap-6">
              <For each={groups}>
                {group => (
                  <Show when={visibleFixtures().some(fixture => fixture.group === group)}>
                    <div class="min-w-36 space-y-1">
                      <h2 class="mb-2 px-3 text-xs font-medium text-muted-foreground">{group}</h2>
                      <For each={visibleFixtures().filter(fixture => fixture.group === group)}>
                        {fixture => (
                          <a
                            href={`#${fixture.id}`}
                            aria-current={selected() === fixture ? "page" : undefined}
                            class={["block curve-popup px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50", selected() === fixture ? "bg-foreground/10 font-medium text-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground"]}
                          >
                            {fixture.title}
                          </a>
                        )}
                      </For>
                    </div>
                  </Show>
                )}
              </For>
              {!visibleFixtures().length && <p class="px-3 text-sm text-muted-foreground">No matching previews.</p>}
            </nav>
          </aside>
          <main class="min-w-0 p-5 sm:p-8 lg:p-12">
            <div class="mx-auto max-w-5xl">
              <header class="mb-8 flex flex-wrap items-start justify-between gap-5">
                <div class="space-y-2">
                  <p class="text-xs text-muted-foreground">{selected().group}</p>
                  <h1 class="text-2xl font-semibold tracking-tight">{selected().title}</h1>
                  <p class="max-w-lg text-sm text-muted-foreground">{selected().description}</p>
                </div>
                <div class="flex flex-wrap items-center gap-2">
                  <Select<Color> value={color()} onValueChange={setColor} options={COLORS.map(value => ({ value, label: value }))}>
                    <SelectTrigger size="sm" aria-label="Preview theme color"><SelectValue /></SelectTrigger>
                    <SelectContent />
                  </Select>
                  <Select<Appearance> value={appearance()} onValueChange={setAppearance} options={[{ value: "system", label: "System" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }]}>
                    <SelectTrigger size="sm" aria-label="Preview appearance"><SelectValue /></SelectTrigger>
                    <SelectContent />
                  </Select>
                  <Button variant="secondary" size="sm" onClick={() => setRevision(value => value + 1)}>Reset preview</Button>
                </div>
              </header>
              <PreviewThemeContext value={{ get color() {
                return color()
              } }}
              >
                <Show when={preview()} keyed>{entry => <entry.fixture.component />}</Show>
              </PreviewThemeContext>
            </div>
          </main>
        </div>
      </ItemPreviewProvider>
    </I18nRuntimeContext>
  )
}
