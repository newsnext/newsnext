import type { RadarDeckCardProps, RadarDeckViewProps } from "@/components/radar/radar-deck-view"
import type { ResolvedRadarSuggestion } from "@/lib/radar"
import { COLORS } from "@newsnext/shared/constants"
import { Button } from "@newsnext/ui/components/button"
import { FlipAnimate } from "@newsnext/ui/components/flip-animate"
import { Input } from "@newsnext/ui/components/input"
import { cn } from "@newsnext/ui/lib/utils"
import { createMemo, createSignal, For } from "solid-js"
import { LiveCardBack } from "@/components/live-card/card-back"
import { LiveCardFront } from "@/components/live-card/card-front"
import { RadarDeckView } from "@/components/radar/radar-deck-view"
import { useFeedParams } from "@/hooks/use-feed-params"
import { sampleItems } from "./live-cards"
import { Section, State } from "./section"

const names = ["Technology", "Design", "Science", "Games", "Open source", "Culture", "Photography", "Reading", "Music", "Travel", "Research", "Daily notes"]
const sampleBoards = [{ id: "reading", name: "Morning reading" }, { id: "research", name: "Research" }]
const suggestions: ResolvedRadarSuggestion[] = names.map((name, index) => ({
  id: `playground:${index}`,
  ruleId: "playground",
  feedId: `playground:feed-${index}`,
  patch: {},
  feed: {
    id: `playground:feed-${index}`,
    version: 1,
    source: { title: name, color: COLORS[index % COLORS.length]! },
    metadata: { title: [name], type: index % 2 ? "list" : "ranking" },
    params: { limit: { type: "number", title: "Item limit", default: 6, min: 1, max: 20 } },
    capabilities: { network: [], cookies: [] },
  },
}))

function SampleRadarCard(props: RadarDeckCardProps) {
  const [flipped, setFlipped] = createSignal(false)
  const [hasOpenedDetails, setHasOpenedDetails] = createSignal(false)
  const [items, setItems] = createSignal(sampleItems)
  const visibleItems = createMemo(() => items().slice(0, Number(props.feed.paramsValue?.limit ?? 6)))
  const parameters = useFeedParams({ get params() {
    return props.feed.params
  }, get initialValues() {
    return props.feed.paramsValue
  } })
  const saveParameters = (params: Record<string, unknown>) => {
    props.onPatchChange({ params })
    parameters.commitParams(params)
  }
  return (
    <div class={cn("select-none font-sans text-xs font-normal leading-4.5 tracking-normal text-foreground", props.class)}>
      <FlipAnimate
        rotate="y"
        flipped={flipped()}
        class={props.feed.source.color}
        front={(
          <LiveCardFront
            feed={props.feed}
            items={visibleItems()}
            isContentFetching={false}
            onRefresh={() => setItems(items => [...items.slice(1), items[0]!])}
            onFlip={() => {
              setHasOpenedDetails(true)
              setFlipped(true)
            }}
          />
        )}
        back={hasOpenedDetails() && (
          <LiveCardBack
            feed={props.feed}
            target={{ kind: "draft" }}
            draftFeedParams={parameters.draftParams}
            hasFeedParams={parameters.hasParams}
            hasFeedParamChanges={parameters.isDirty}
            feedParamValidation={parameters.validation}
            onFeedParamChange={parameters.updateDraftParam}
            onSaveFeedParams={() => saveParameters(parameters.getDraftParams())}
            onResetFeedParams={() => saveParameters({})}
            onDiscardFeedParams={parameters.discardDraftParams}
            onSaveFeedMeta={metadata => props.onPatchChange({ metadata })}
            onFlip={() => setFlipped(false)}
          />
        )}
      />
    </div>
  )
}

export function RadarFixture() {
  const [count, setCount] = createSignal(3)
  const [revision, setRevision] = createSignal(0)
  const [created, setCreated] = createSignal("")
  const visibleSuggestions = createMemo(() => suggestions.slice(0, count()))
  const changeCount = (value: number) => {
    const normalized = Math.max(1, Math.min(names.length, Math.trunc(value)))
    setCount(normalized)
    setCreated("")
    return normalized
  }
  const createCard: RadarDeckViewProps["onCreate"] = async (input) => {
    const suggestion = suggestions.find(suggestion => suggestion.feedId === input.feedId)!
    const title = input.patch.metadata?.title?.join(" ") ?? suggestion.feed.source.title
    setCreated(`Created ${title} in ${sampleBoards.find(board => board.id === input.boardId)!.name}`)
    return { cardId: crypto.randomUUID() }
  }
  return (
    <div class="space-y-6">
      <Section title="Card count" surface>
        <div class="flex flex-wrap items-center gap-3">
          <Input
            type="number"
            min={1}
            max={names.length}
            step={1}
            class="w-20"
            aria-label="Card count"
            value={count()}
            onInput={(event) => {
              if (!Number.isFinite(event.currentTarget.valueAsNumber)) return
              event.currentTarget.value = String(changeCount(event.currentTarget.valueAsNumber))
            }}
            onBlur={event => event.currentTarget.value = String(count())}
          />
          <For each={[1, 2, 3, 5, 8, 12]}>{value => <Button size="sm" variant={count() === value ? "default" : "secondary"} aria-pressed={count() === value ? "true" : "false"} onClick={() => changeCount(value)}>{value}</Button>}</For>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setRevision(revision => revision + 1)
              setCreated("")
            }}
          >
            Reset cards
          </Button>
        </div>
        <p class="text-xs text-muted-foreground">Drag the card header, use the arrows, or click a side card. Edits and creation stay in this preview.</p>
      </Section>
      <State title="Interactive fan" flush>
        <div class="overflow-x-auto">
          <div class="flex min-h-160 min-w-[48rem] items-center justify-center bg-black/75 px-8 py-10">
            <For each={[revision()]}>{() => <RadarDeckView suggestions={visibleSuggestions()} boards={sampleBoards} initialBoardId="reading" Card={SampleRadarCard} onCreate={createCard} onCreated={() => {}} />}</For>
          </div>
        </div>
      </State>
      <output aria-live="polite" class="block min-h-5 text-sm text-muted-foreground">{created()}</output>
    </div>
  )
}
