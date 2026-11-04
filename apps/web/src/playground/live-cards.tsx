import type { FeedParamSchemaMap, LiveCardMetadata } from "@newsnext/sdk/models"
import type { LiveCardViewModel, NewsItem } from "@/typings/feed"
import { Button } from "@newsnext/ui/components/button"
import { FlipAnimate } from "@newsnext/ui/components/flip-animate"
import { createMemo, createSignal, For, untrack } from "solid-js"
import { ParameterSettings } from "@/components/card-shell/settings/parameter-settings"
import { LiveCardBack } from "@/components/live-card/card-back"
import { LiveCardFront } from "@/components/live-card/card-front"
import { LiveCardIdentityContext } from "@/components/live-card/live-card-identity-context"
import { NewsItemPreview, NewsItemPreviewDialog } from "@/components/live-card/news-item-preview"
import { useFeedParams } from "@/hooks/use-feed-params"
import { samplePicture } from "./media"
import { initializeState, State, StateGrid } from "./section"
import { StateFrame } from "./state-frame"

const now = Date.now()
export const sampleItems: NewsItem[] = [
  "A calmer place for your daily sources",
  "Solid 2: fine-grained updates and familiar components",
  "把每天关注的信息放在一起，保留足够的上下文与清晰的阅读层次",
  "Small details make a better reading experience, even when a title wraps onto several lines",
  "Build a board around what matters to you",
  "Good interfaces leave room for the content",
].map((title, index) => ({
  url: `https://example.com/articles/${index + 1}`,
  title: [title],
  publishedAt: now - index * 1_800_000,
  content: { text: `${title}\n\nA local sample article for previewing reading styles, hover cards and keyboard navigation.\n\nClear hierarchy, comfortable spacing and shared theme colors.` },
}))

type Layout = "ranking" | "list" | "timeline"

const sampleParams: FeedParamSchemaMap = {
  account: { type: "text", title: "Account", default: "newsnext", required: true },
  website: { type: "url", title: "Website", default: "https://example.com", required: true },
  limit: { type: "number", title: "Item limit", default: 20, min: 1, max: 50 },
  order: { type: "select", title: "Order", default: "latest", values: [{ value: "latest", label: "Latest" }, { value: "oldest", label: "Oldest" }] },
  topics: { type: "multiselect", title: "Topics", default: ["design"], values: [{ value: "design", label: "Design" }, { value: "code", label: "Code" }, { value: "science", label: "Science" }] },
  includeReplies: { type: "switch", title: "Include replies", default: false },
}

function createSampleFeed(): LiveCardViewModel {
  return {
    id: "playground-card",
    feedId: "playground:preview",
    boardId: null,
    version: 1,
    capabilities: { network: [], cookies: [] },
    source: { title: "NewsNext", color: "blue" },
    metadata: { title: ["Morning reading"], type: "ranking" },
    feedMetadata: { title: ["Morning reading"] },
    params: sampleParams,
  }
}

function LayoutSample(props: { layout: Layout }) {
  const [items, setItems] = createSignal(sampleItems)
  const feed = createMemo<LiveCardViewModel>(() => ({ ...createSampleFeed(), metadata: { title: ["Morning reading"], type: props.layout === "timeline" ? undefined : props.layout } }))
  const refresh = () => setItems(items => [...items.slice(1), items[0]!])
  return (
    <div class="space-y-3">
      <Button variant="secondary" size="sm" onClick={refresh}>Refresh sample</Button>
      <div class="blue h-125 w-full max-w-100 font-sans text-xs leading-4.5 text-foreground"><LiveCardFront feed={feed()} items={items()} isContentFetching={false} onRefresh={refresh} /></div>
    </div>
  )
}
export function LiveCardsFixture() {
  return <StateGrid><For each={["ranking", "list", "timeline"] as const}>{layout => <State title={layout}><LayoutSample layout={layout} /></State>}</For></StateGrid>
}

type ParameterState = "Read only" | "Editing unchanged" | "Modified" | "Validation errors" | "Saving" | "Save failed"
function ParameterSample(props: { state: ParameterState }) {
  const state = untrack(() => props.state)
  const parameters = useFeedParams({ params: sampleParams })
  let root: HTMLDivElement | undefined
  const save = () => {
    if (state === "Saving")
      return new Promise<void>(() => undefined)
    if (state === "Save failed")
      throw new Error("Sample save failure. Your changes are preserved.")
    parameters.commitParams(parameters.getDraftParams())
  }
  if (state !== "Read only") {
    initializeState(() => root, element => element.querySelector<HTMLButtonElement>("button[title=\"Edit parameters\"]")!.click(), () => {
      if (state === "Editing unchanged") return
      parameters.updateDraftParam("account", state === "Validation errors" ? "" : "reading-notes")
      if (state === "Validation errors") {
        parameters.updateDraftParam("website", "invalid-url")
        parameters.updateDraftParam("limit", 60)
      }
    }, (element) => {
      if (state === "Saving" || state === "Save failed")
        [...element.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Save")!.click()
    })
  }
  return <div ref={root}><ParameterSettings params={sampleParams} draftFeedParams={parameters.draftParams} hasFeedParams={parameters.hasParams} hasFeedParamChanges={parameters.isDirty} feedParamValidation={parameters.validation} onFeedParamChange={parameters.updateDraftParam} onSaveFeedParams={save} onResetFeedParams={() => parameters.commitParams({})} onDiscardFeedParams={parameters.discardDraftParams} /></div>
}
export function ParametersFixture() {
  return <StateGrid><For each={["Read only", "Editing unchanged", "Modified", "Validation errors", "Saving", "Save failed"] as const}>{state => <State title={state}><ParameterSample state={state} /></State>}</For></StateGrid>
}

function CardDetailsSample(props: { state: "Front" | "Details" | "Editing metadata" | "Editing parameters" }) {
  const state = untrack(() => props.state)
  const [flipped, setFlipped] = createSignal(state !== "Front")
  const [metadata, setMetadata] = createSignal<LiveCardMetadata>(createSampleFeed().metadata)
  const parameters = useFeedParams({ params: sampleParams })
  const feed = createMemo(() => ({ ...createSampleFeed(), metadata: metadata() }))
  let root: HTMLDivElement | undefined
  if (state.startsWith("Editing"))
    initializeState(() => root, element => element.querySelector<HTMLButtonElement>(state === "Editing metadata" ? "button[title=\"Edit metadata\"]" : "button[title=\"Edit parameters\"]")!.click())
  return (
    <div ref={root} class="blue h-125 w-full max-w-100 font-sans text-xs leading-4.5 text-foreground">
      <FlipAnimate
        rotate="y"
        flipped={flipped()}
        front={<LiveCardFront feed={feed()} items={sampleItems} isContentFetching={false} onRefresh={() => {}} onFlip={() => setFlipped(true)} />}
        back={(
          <LiveCardBack
            feed={feed()}
            target={{ kind: "draft" }}
            draftFeedParams={parameters.draftParams}
            hasFeedParams={parameters.hasParams}
            hasFeedParamChanges={parameters.isDirty}
            feedParamValidation={parameters.validation}
            onFeedParamChange={parameters.updateDraftParam}
            onSaveFeedParams={() => parameters.commitParams(parameters.getDraftParams())}
            onResetFeedParams={() => parameters.commitParams({})}
            onDiscardFeedParams={parameters.discardDraftParams}
            onSaveFeedMeta={(patch) => {
              setMetadata(previous => ({ ...previous, ...patch }))
            }}
            onResetFeedMeta={() => {
              setMetadata(createSampleFeed().metadata)
            }}
            onFlip={() => setFlipped(false)}
          />
        )}
      />
    </div>
  )
}
export function LiveCardDetailsFixture() {
  return <StateGrid><For each={["Front", "Details", "Editing metadata", "Editing parameters"] as const}>{state => <State title={state}><CardDetailsSample state={state} /></State>}</For></StateGrid>
}

const mediaItems: NewsItem[] = sampleItems.slice(0, 4).map((item, index) => ({
  ...item,
  info: { author: { name: index % 2 ? "Reading notes" : "NewsNext", icon: "/icon/icon.svg", url: `https://example.com/authors/${index}` }, duration: { value: 8, text: "8 min read" } },
  stats: { likes: 1234 + index * 13, comments: 24, views: 50200, reposts: 18 },
  content: { ...item.content, thumbnail: samplePicture, pictures: [samplePicture, "/icon/icon.svg"], markdown: "## A week of reading\n\nA sample article with **formatted content**, author information, statistics and multiple pictures.\n\n> Click this preview to open the reading dialog.\n\n| Source | Updates |\n| --- | --- |\n| Design | 12 |\n| Science | 8 |" },
}))

function ArticleSample(props: { kind: "gallery" | "text" | "title", initialIndex?: number }) {
  const [index, setIndex] = createSignal(() => props.initialIndex ?? 0)
  const [open, setOpen] = createSignal(false)
  const item = createMemo(() => props.kind === "gallery" ? mediaItems[0]! : props.kind === "text" ? sampleItems[0]! : { ...sampleItems[0]!, content: undefined })
  return (
    <LiveCardIdentityContext value={{ title: ["Reading notes"], color: "blue" }}>
      <NewsItemPreview item={item()} pictureIndex={index()} onPictureIndexChange={setIndex} onOpen={() => setOpen(true)} />
      <NewsItemPreviewDialog item={item()} open={open()} index={index()} onIndexChange={setIndex} onClose={() => setOpen(false)} />
    </LiveCardIdentityContext>
  )
}
export function ArticleDialogExample(props: { media: boolean }) {
  const [index, setIndex] = createSignal(0)
  const [open, setOpen] = createSignal(true)
  return <LiveCardIdentityContext value={{ title: ["Reading notes"], color: "blue" }}><NewsItemPreviewDialog item={props.media ? mediaItems[0]! : sampleItems[0]!} open={open()} index={index()} onIndexChange={setIndex} onClose={() => setOpen(false)} /></LiveCardIdentityContext>
}
export function LiveCardMediaFixture() {
  const feed = { ...createSampleFeed(), metadata: { title: ["Reading notes"], type: "list" as const } }
  return (
    <div class="space-y-6">
      <StateGrid>
        <State title="Card · authors and statistics"><div class="blue h-125 w-full max-w-100 font-sans text-xs leading-4.5 text-foreground"><LiveCardFront feed={feed} items={mediaItems} isContentFetching={false} onRefresh={() => {}} /></div></State>
        <State title="Text preview"><ArticleSample kind="text" /></State>
        <State title="Title only"><ArticleSample kind="title" /></State>
        <State title="Gallery · first picture"><ArticleSample kind="gallery" /></State>
        <State title="Gallery · second picture"><ArticleSample kind="gallery" initialIndex={1} /></State>
      </StateGrid>
      <StateGrid>
        <StateFrame state="article-text" title="Open article" height={640} />
        <StateFrame state="article-media" title="Open article with pictures" height={640} />
      </StateGrid>
    </div>
  )
}

type FeedState = "empty" | "loading" | "error" | "stale" | "refreshing" | "login" | "unavailable"
function FeedStateCard(props: { state: FeedState }) {
  const [recovered, setRecovered] = createSignal(false)
  const hasContent = () => recovered() || props.state === "stale" || props.state === "refreshing"
  return (
    <State title={props.state}>
      <div class="blue h-125 w-full max-w-100 font-sans text-xs leading-4.5 text-foreground">
        <LiveCardFront feed={createSampleFeed()} items={hasContent() ? sampleItems : []} isContentFetching={!recovered() && (props.state === "loading" || props.state === "refreshing")} canRefresh={props.state !== "loading"} feedErrorMessage={!recovered() && (props.state === "error" || props.state === "stale") ? "The source could not be reached. Try again." : undefined} feedLoginUrl={!recovered() && props.state === "login" ? "https://example.com/login" : undefined} feedRecovery={!recovered() && props.state === "unavailable" ? <Button variant="secondary" onClick={() => setRecovered(true)}>Reconnect sample browser</Button> : undefined} onRefresh={() => setRecovered(true)} />
      </div>
    </State>
  )
}

export function LiveCardStatesFixture() {
  return <div class="grid grid-cols-[repeat(auto-fit,minmax(min(100%,22rem),1fr))] gap-6"><For each={["empty", "loading", "error", "stale", "refreshing", "login", "unavailable"] as const}>{state => <FeedStateCard state={state} />}</For></div>
}
