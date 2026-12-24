import type { NewsItem } from "@/types/feed"
import { describe, expect, it } from "bun:test"
import { createCardPresentation } from "./card-presentation"
import { informationText } from "./information"

const alice = { id: "test:user:alice", name: "Alice", icon: "/alice", url: "/alice/home" }
const tech = { id: "test:community:tech", name: "Tech", icon: "/tech" }
const item: NewsItem = { title: ["Post"], url: "/post", info: { contributor: alice, community: tech } }
const card = { title: ["Latest"], icon: "/platform" }

describe("role-independent information allocation", () => {
  it("keeps readable entity names alongside their images", () => {
    const plan = createCardPresentation({ card, item })
    expect(plan.icon?.src).toBe("/alice")
    expect(informationText(plan.annotation)).toBe("Alice · Tech")
    expect(item.info?.contributor).toEqual(alice)
  })
  it("omits the metadata entity regardless of the relationship key or displayed name", () => {
    const plan = createCardPresentation({ card: { ...card, title: [{ ...alice, name: "Account Alice" }] }, item })
    expect(plan.icon?.src).toBe("/tech")
    expect(informationText(plan.annotation)).toBe("Tech")
  })
  it("never establishes identity from equal names or a shared placeholder", () => {
    const other = { id: "test:user:bob", name: "Alice", icon: "/alice" }
    const plan = createCardPresentation({ card: { ...card, badge: "/alice", title: [other] }, item })
    expect(informationText(plan.annotation)).toBe("Alice · Tech")
  })
  it("deduplicates equal pictures without claiming that the platform represents an entity", () => {
    const plan = createCardPresentation({ card: { ...card, icon: "/alice", badge: "/alice" }, item })
    expect(plan.header.badge).toBeUndefined()
    expect(plan.icon?.src).toBe("/tech")
    expect(informationText(plan.annotation)).toBe("Alice · Tech")
  })
  it("keeps the card avatar and image ownership only when the card supplies the detail header", () => {
    const widget = { ...card, avatarSeed: "clock", appOwnedIcon: true, icon: alice.icon, badge: "/badge" }
    const own = createCardPresentation({ card: widget, item: { ...item, info: {} }, view: "detail" })
    expect(own.header).toMatchObject({ name: "Latest", avatarSeed: "clock", icon: alice.icon, appOwnedIcon: true, badge: "/badge" })
    const entity = createCardPresentation({ card: widget, item, view: "detail" })
    expect(entity.header.name).toBe("Alice")
    expect(entity.header.icon).toBe(alice.icon)
    expect(entity.header.appOwnedIcon).toBeUndefined()
    expect(entity.header.avatarSeed).toBeUndefined()
    expect(entity.header.badge).toBeUndefined()
  })
  it("supports multiple artists without conflating an album and a playlist sharing a cover", () => {
    const song: NewsItem = { title: ["Song"], url: "/song", info: { artists: [alice, { id: "test:user:bob", name: "Bob" }], album: { id: "test:album:1", name: "Album", icon: "/cover" }, duration: "03:42" } }
    const plan = createCardPresentation({ card: { badge: "/cover", title: [{ id: "test:playlist:1", name: "Playlist", icon: "/cover" }] }, item: song })
    expect(plan.icon?.src).toBe("/alice")
    expect(informationText(plan.annotation)).toBe("Alice · Bob · Album · 03:42")
  })
  it("deduplicates one entity across relationship groups and retains unidentified entities", () => {
    const plan = createCardPresentation({ card, item: { ...item, info: { contributors: [alice, alice, { name: "Unknown" }, { name: "Unknown" }] } } })
    expect(informationText(plan.annotation)).toBe("Alice · Unknown · Unknown")
  })
  it("preserves numeric/boolean values and hidden formatted facts", () => {
    const plan = createCardPresentation({ card, item: { ...item, info: { price: { value: 0, text: "$0" }, available: false, count: 0, internal: { value: false, hidden: true } } } })
    expect(informationText(plan.annotation)).toBe("$0 · false · 0")
  })
  it.each(["card", "detail"] as const)("omits unavailable entity names in %s views", (view) => {
    const snapshot: NewsItem = JSON.parse(JSON.stringify({ ...item, info: {
      author: { name: null, icon: "/missing" },
      contributor: alice,
      count: 0,
      available: false,
    } }))
    const plan = createCardPresentation({ card, item: snapshot, view })
    expect(plan.header.name).toBe(view === "detail" ? "Alice" : "Latest")
    expect(plan.icon?.src).toBe(view === "detail" ? undefined : "/alice")
    expect(informationText(plan.annotation)).toBe(view === "detail" ? "0 · false" : "Alice · 0 · false")
  })
  it("allocates details independently and reserves its own first related entity", () => {
    const plan = createCardPresentation({ card: { ...card, title: [alice] }, item, view: "detail" })
    expect(plan.header.name).toBe("Alice")
    expect(informationText(plan.annotation)).toBe("Tech")
  })
  it("does not repeat its own detail header when an entity has no public identity", () => {
    const plan = createCardPresentation({ card, item: { ...item, info: { artist: { name: "Unknown artist" }, genre: "Jazz" } }, view: "detail" })
    expect(plan.header.name).toBe("Unknown artist")
    expect(informationText(plan.annotation)).toBe("Jazz")
  })
  it("uses an independent thumbnail when no entity image is allocated", () => {
    const plan = createCardPresentation({ card, item: { title: ["Post"], url: "/post", content: { thumbnail: "/cover" }, stats: { likes: 0 }, publishedAt: 10 } })
    expect(plan.icon?.src).toBe("/cover")
    expect(plan.stats).toEqual({ likes: 0 })
    expect(plan.publishedAt).toBe(10)
  })
})

it("deduplicates info entities already present in the item title", () => {
  const plan = createCardPresentation({ card, item: { ...item, title: [alice, "Post"] } })
  expect(plan.title).toBe("Alice · Post")
  expect(plan.icon?.src).toBe("/tech")
  expect(informationText(plan.annotation)).toBe("Tech")
})

it("uses collection identity to deduplicate info when the title is plain text", () => {
  const plan = createCardPresentation({
    card: { title: ["Alice"], collection: { id: alice.id, url: alice.url, icon: alice.icon }, badge: alice.icon },
    item,
  })
  expect(plan.header.name).toBe("Alice")
  expect(plan.icon?.src).toBe("/tech")
  expect(informationText(plan.annotation)).toBe("Tech")
})
