import type { NewsItem } from "@/typings/feed"
import { feedEntityPart, feedText } from "@newsnext/sdk/models"
import { describe, expect, it } from "vitest"
import { createCardPresentation } from "./card-presentation"

const alice = { id: "test:user:alice", name: "Alice", icon: "/alice", url: "/alice/home" }
const tech = { id: "test:community:tech", name: "Tech", icon: "/tech" }
const item: NewsItem = { title: "Post", url: "/post", info: { contributor: alice, community: tech } }
const card = { name: "Latest", icon: "/platform" }

describe("role-independent information allocation", () => {
  it("keeps readable entity names until their own image loads", () => {
    expect(feedText(createCardPresentation({ card, item }).annotation)).toBe("Alice · Tech")
    const plan = createCardPresentation({ card, item, itemPictures: ["/alice", "/tech"] })
    expect(plan.icon?.src).toBe("/alice")
    expect(feedText(plan.annotation)).toBe("Tech")
    expect(item.info?.contributor).toEqual(alice)
  })
  it("omits the metadata entity regardless of the relationship key or displayed name", () => {
    const plan = createCardPresentation({ card: { ...card, titleParts: [feedEntityPart({ ...alice, name: "Account Alice" })] }, item })
    expect(plan.icon?.src).toBe("/tech")
    expect(feedText(plan.annotation)).toBe("Tech")
  })
  it("never establishes identity from equal names or a shared placeholder", () => {
    const other = { id: "test:user:bob", name: "Alice", icon: "/alice" }
    const plan = createCardPresentation({ card: { ...card, badge: "/alice", titleParts: [feedEntityPart(other)] }, item, headerPictures: ["/alice"] })
    expect(feedText(plan.annotation)).toBe("Alice · Tech")
  })
  it("deduplicates equal pictures without claiming that the platform represents an entity", () => {
    const plan = createCardPresentation({ card: { ...card, icon: "/alice", badge: "/alice" }, item, headerPictures: ["/alice"] })
    expect(plan.header.badge).toBeUndefined()
    expect(plan.icon?.src).toBe("/tech")
    expect(feedText(plan.annotation)).toBe("Alice · Tech")
  })
  it("supports multiple artists without conflating an album and a playlist sharing a cover", () => {
    const song: NewsItem = { title: "Song", url: "/song", info: { artists: [alice, { id: "test:user:bob", name: "Bob" }], album: { id: "test:album:1", name: "Album", icon: "/cover" }, duration: "03:42" } }
    const plan = createCardPresentation({ card: { name: "Playlist", badge: "/cover", titleParts: [feedEntityPart({ id: "test:playlist:1", name: "Playlist", icon: "/cover" })] }, item: song, headerPictures: ["/cover"], itemPictures: ["/alice"] })
    expect(plan.icon?.src).toBe("/alice")
    expect(feedText(plan.annotation)).toBe("Bob · Album · 03:42")
  })
  it("deduplicates one entity across relationship groups and retains unidentified entities", () => {
    const plan = createCardPresentation({ card, item: { ...item, info: { contributors: [alice, alice, { name: "Unknown" }, { name: "Unknown" }] } } })
    expect(feedText(plan.annotation)).toBe("Alice · Unknown · Unknown")
  })
  it("preserves numeric/boolean values and hidden formatted facts", () => {
    const plan = createCardPresentation({ card, item: { ...item, info: { price: { value: 0, text: "$0" }, available: false, count: 0, internal: { value: false, hidden: true } } } })
    expect(feedText(plan.annotation)).toBe("$0 · false · 0")
  })
  it("allocates details independently and reserves its own first related entity", () => {
    const plan = createCardPresentation({ card: { ...card, titleParts: [feedEntityPart(alice)] }, item, view: "detail" })
    expect(plan.header.name).toBe("Alice")
    expect(feedText(plan.annotation)).toBe("Tech")
  })
  it("does not repeat its own detail header when an entity has no public identity", () => {
    const plan = createCardPresentation({ card, item: { ...item, info: { artist: { name: "Unknown artist" }, genre: "Jazz" } }, view: "detail" })
    expect(plan.header.name).toBe("Unknown artist")
    expect(feedText(plan.annotation)).toBe("Jazz")
  })
  it("uses an independent thumbnail when no entity image is allocated", () => {
    const plan = createCardPresentation({ card, item: { title: "Post", url: "/post", content: { thumbnail: "/cover" }, stats: { likes: 0 }, publishedAt: 10 } })
    expect(plan.icon?.src).toBe("/cover")
    expect(plan.stats).toEqual({ likes: 0 })
    expect(plan.publishedAt).toBe(10)
  })
})
