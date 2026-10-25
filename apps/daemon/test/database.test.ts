import type { WorkspaceLiveCard } from "@newsnext/internal-contracts/native-protocol"
import type { RetainedLoad } from "../src/database/history.ts"
import type { JsonObject } from "../src/identity.ts"
import { Database as SQLite } from "bun:sqlite"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { sql } from "drizzle-orm"
import { it as baseIt, expect } from "vitest"
import { connect, SCHEMA_VERSION, writeTransaction } from "../src/database/connection.ts"
import { Database } from "../src/database/index.ts"
import { cachePath } from "../src/database/paths.ts"
import { collectionPolicies } from "../src/database/tables.ts"
import { fingerprintStoredJson } from "../src/identity.ts"

const it = baseIt.extend<{ path: string, db: Database, history: Awaited<ReturnType<typeof connect>>, cache: Awaited<ReturnType<typeof connect>> }>({
  path: async ({ task: _task }, use) => {
    const root = await mkdtemp(join(tmpdir(), "newsnext-js-test-"))
    try {
      await use(join(root, "newsnext.history.db"))
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  },
  db: async ({ path }, use) => {
    const db = await Database.open(path, { create: true })
    try {
      await use(db)
    } finally {
      await db.close()
    }
  },
  history: async ({ db }, use) => {
    const history = await connect(db.path)
    try {
      await use(history)
    } finally {
      history.client.close()
    }
  },
  cache: async ({ db }, use) => {
    const cache = await connect(cachePath(db.path))
    try {
      await use(cache)
    } finally {
      cache.client.close()
    }
  },
})
export const retained = (time: number, items: JsonObject[], params: JsonObject = {}): RetainedLoad => ({ fetchedAt: time, params, result: { items, metadata: { type: "ranking" }, feed: { id: "test:ranking", version: 1 } } })

const searchCards = (params: JsonObject[]): WorkspaceLiveCard[] => params.map((params, index) => ({ cardId: `scope-${index}`, workerId: "worker", feedId: "test:ranking", createdAt: 1, source: null, patch: { params } }))

it("history preserves ranking, absent/null stats, content reuse and reopen", async ({ history, db, path }) => {
  const first = retained(1000, [{ url: "a", title: "模型新闻", stats: null }, { url: "b", title: "Other" }])
  expect(await db.retain("worker", first)).toBe(true)
  expect(await db.retain("worker", first)).toBe(false)
  expect(await db.retain("worker", retained(2000, [{ url: "b", title: "Other", stats: { views: 10 } }, { url: "a", title: "模型新闻", stats: { views: 20 } }]))).toBe(true)
  const page = await db.query({ type: "datasets", limit: 1 })
  expect.assert("datasets" in page)
  const dataset = page.datasets[0]!
  expect(dataset.observationCount).toBe(2)
  const result = await db.query({ type: "get", datasetId: dataset.id, observedAt: 1000 })
  expect.assert("observation" in result && result.observation)
  expect(result.observation.items[0]!.value.stats).toBeNull()
  expect(Object.hasOwn(result.observation.items[1]!.value, "stats")).toBe(false)
  const diff = await db.query({ type: "compare", datasetId: dataset.id, before: 1000, after: 2000 })
  expect.assert("diff" in diff && diff.diff)
  expect(diff.diff.moved).toHaveLength(2)
  expect(diff.diff.updated).toHaveLength(2)
  expect(diff.diff.updated.map(item => item.changedFields)).toStrictEqual([["stats"], ["stats"]])
  const counts = await history.db.get<{ contents: number, snapshots: number }>(sql`SELECT (SELECT count(*) FROM history_contents) contents, (SELECT count(*) FROM history_snapshots) snapshots`)
  expect(counts!.contents).toBe(2)
  expect(counts!.snapshots).toBe(2)
  const reopened = await Database.open(path, { readonly: true })
  try {
    expect(await reopened.query({ type: "get", datasetId: dataset.id, observedAt: 1000 })).toStrictEqual(result)
  } finally {
    await reopened.close()
  }
})

it("preserves relationship order in caches, history and search, including order-only changes", async ({ db }) => {
  const source = { name: "Publisher", icon: "/publisher" }
  const author = { name: "Author" }
  const first = { url: "a", title: "Article", info: { source, author } }
  await db.putCache("order-test", [{ key: "item", value: first }])
  const cached = (await db.getCache("order-test", ["item"])).entries.item!.value as JsonObject
  expect(Object.keys(cached.info!)).toEqual(["source", "author"])
  await db.retain("worker", retained(1000, [first]))
  await db.retain("worker", retained(2000, [{ ...first, info: { author, source } }]))
  const dataset = (await db.query({ type: "datasets" })).datasets[0]!
  const before = await db.query({ type: "get", datasetId: dataset.id, observedAt: 1000 })
  const after = await db.query({ type: "get", datasetId: dataset.id, observedAt: 2000 })
  expect(Object.keys(before.observation!.items[0]!.value.info!)).toEqual(["source", "author"])
  expect(Object.keys(after.observation!.items[0]!.value.info!)).toEqual(["author", "source"])
  const diff = await db.query({ type: "compare", datasetId: dataset.id, before: 1000, after: 2000 })
  expect(diff.diff!.updated[0]!.changedFields).toEqual(["info"])
  const search = await db.search(searchCards([{}]), { limit: 10 })
  expect(Object.keys(search.items[0]!.value.info!)).toEqual(["author", "source"])
})

it("ranking history preserves gaps, content revisions and dataset boundaries", async ({ db }) => {
  const card = { ...searchCards([{}])[0]!, workerId: "current-worker", historyWorkerId: "worker" }
  await db.retain("worker", retained(1000, [{ url: "a", title: "Original" }, { url: "b", title: "Other" }]))
  await db.retain("worker", retained(2000, [{ url: "b", title: "Other" }]))
  await db.retain("worker", retained(3000, [{ url: "b", title: "Other" }, { url: "a", title: "Updated" }]))
  await db.retain("worker", retained(4000, []))
  await db.retain("worker", retained(5000, [{ url: "a", title: "Other params" }], { stream: "other" }))
  await db.retain("other-worker", retained(6000, [{ url: "a", title: "Other worker" }]))
  const versioned = retained(7000, [{ url: "a", title: "Other version" }])
  versioned.result.feed.version = 2
  await db.retain("worker", versioned)
  const otherSource = retained(8000, [{ url: "a", title: "Other source" }])
  otherSource.result.feed.id = "other:ranking"
  await db.retain("worker", otherSource)
  const positions = [
    { observedAt: 1000, position: 1 },
    { observedAt: 2000, position: null },
    { observedAt: 3000, position: 2 },
    { observedAt: 4000, position: null },
  ]
  expect(await db.rankingPositions(card, 1, {}, "a", 0)).toStrictEqual(positions)
  expect(await db.rankingPositions(card, 1, {}, "a", 2000)).toStrictEqual(positions.slice(1))
  expect(await db.rankingPositions(card, 1, {}, "missing", 0)).toStrictEqual(positions.map(point => ({ ...point, position: null })))
})

it("failed retention rolls back all tables, including search indexes", async ({ db }) => {
  await expect(db.retain("worker", retained(1000, [{ url: "a", title: "模型新闻" }, { title: "missing URL" }]))).rejects.toThrow(/URL/)
  const result = await db.inspect()
  expect(result.counts).toStrictEqual({ datasets: 0, observations: 0, searchItems: 0 })
  expect(await db.search(searchCards([{}, { stream: "other" }]), { keyword: "模型新闻", limit: 50 })).toStrictEqual({ items: [] })
})

it("comparison treats equivalent stored numbers as unchanged", async ({ history, db }) => {
  await db.retain("worker", retained(1000, [{ url: "a", title: "A", stats: { views: 2010 } }]))
  const json = "{\"views\":2010.0}"
  await history.client.query("UPDATE history_metrics SET value_json = ?, fingerprint = ?").run(json, fingerprintStoredJson("history-metrics", json))
  await db.retain("worker", retained(2000, [{ url: "a", title: "A", stats: { views: 2010 } }]))
  const dataset = (await db.query({ type: "datasets" })).datasets[0]!
  const compared = await db.query({ type: "compare", datasetId: dataset.id, before: 1000, after: 2000 })
  expect(compared.diff!.updated).toStrictEqual([])
})

it("concurrent writes own separate transactions and preserve counts", async ({ db }) => {
  const writes = Array.from({ length: 12 }, (_, i) => db.retain("worker", retained(1000 + i, [{ url: "a", title: "模型" }])))
  expect(await Promise.all(writes)).toStrictEqual(Array.from({ length: 12 }).fill(true))
  const result = await db.query({ type: "datasets" })
  expect.assert("datasets" in result)
  expect(result.datasets[0]!.observationCount).toBe(12)
  const page = await db.query({ type: "observations", datasetId: result.datasets[0]!.id, limit: 5 })
  expect.assert("observations" in page)
  expect(page.hasMore).toBe(true)
  expect(page.nextCursor).toBe(1004)
})

it("a blocked database write leaves the main event loop responsive", async ({ db, history }) => {
  history.client.exec("BEGIN IMMEDIATE")
  let settled = false
  const writing = db.retain("worker", retained(1000, [{ url: "a", title: "Committed" }])).then(
    value => ({ value }),
    error => ({ error }),
  ).finally(() => {
    settled = true
  })
  try {
    await new Promise(resolve => setTimeout(resolve, 30))
    expect(settled, "The main-thread timer must run while SQLite waits for the write lock").toBe(false)
  } finally {
    history.client.exec("COMMIT")
  }
  expect(await writing).toStrictEqual({ value: true })
})

it("shutdown drains accepted history, cache and policy writes before releasing ownership", async ({ db, path }) => {
  const writes = Array.from({ length: 12 }, (_, i) => db.retain("worker", retained(1000 + i, [{ url: "a", title: `Item ${i}` }])))
  const cacheWrite = db.putCache("test", [{ key: "saved", value: true }])
  const policies = new Map<string, JsonObject>([["stream", { next_run_at: 42 }]])
  const policyWrite = db.saveCollection(policies, new Map([["request", "stream"]]))
  const closing = db.close()
  await expect(db.query({ type: "datasets" })).rejects.toThrow(/closed/)
  expect(await Promise.all(writes)).toStrictEqual(Array.from({ length: 12 }).fill(true))
  await Promise.all([cacheWrite, policyWrite, closing, db.close()])
  const reopened = await Database.open(path)
  try {
    expect((await reopened.query({ type: "datasets" })).datasets[0]!.observationCount).toBe(12)
    expect((await reopened.getCache("test", ["saved"])).entries.saved!.value).toBe(true)
    expect(await reopened.collectionState()).toStrictEqual({ policies, bindings: new Map([["request", "stream"]]) })
  } finally {
    await reopened.close()
  }
})

it("uncloneable writes release capacity and cache keys retain safe lookup semantics", async ({ db }) => {
  const invalid = [{ key: "invalid", value: (() => {}) as unknown as JsonObject }]
  for (let i = 0; i < 3; i++) await expect(db.putCache("test", invalid)).rejects.toMatchObject({ name: "DataCloneError" })
  await db.putCache("test", [{ key: "__proto__", value: true }])
  const { entries } = await db.getCache("test", ["__proto__", "toString"])
  expect(Object.getOwnPropertyDescriptor(entries, "__proto__")!.value.value).toBe(true)
  expect(entries.toString).toBeUndefined()
  expect(Object.getPrototypeOf(entries)).toBeNull()
})

it("nested native Drizzle savepoints roll back the entire failed child", async ({ history }) => {
  writeTransaction(history.client, (tx) => {
    tx.insert(collectionPolicies).values({ streamKey: "root", stateJson: "{}" }).run()
    expect(() => tx.transaction((child) => {
      child.insert(collectionPolicies).values({ streamKey: "child", stateJson: "{}" }).run()
      child.transaction((grandchild) => {
        grandchild.insert(collectionPolicies).values({ streamKey: "grandchild", stateJson: "{}" }).run()
        throw new Error("rollback")
      })
    })).toThrow(/rollback/)
  })
  expect((await history.db.select().from(collectionPolicies)).map(row => row.streamKey)).toStrictEqual(["root"])
})

it("trigram FTS and short-term scans retains exact punctuation, order and one-character matches", async ({ db }) => {
  await db.retain("worker", retained(1000, [{ url: "a", title: "模型新闻" }, { url: "b", title: "型模新闻" }, { url: "c", title: "模型-新闻" }], { stream: 1 }))
  await db.retain("worker", retained(1000, [{ url: "d", title: "模型新闻", body: "ABC hello" }], { stream: 2 }))
  const cards = searchCards([1, 2].map(stream => ({ stream })))
  expect((await db.search(cards, { limit: 50, keyword: "模型新闻" })).items.map(item => item.value.url)).toStrictEqual(["a", "d"])
  expect((await db.search(cards, { limit: 50, keyword: "模" })).items).toHaveLength(4)
  expect((await db.search(cards, { limit: 50, keyword: "模型-新" })).items.map(item => item.value.url)).toStrictEqual(["c"])
  expect((await db.search(cards, { limit: 50, keyword: "hello", fullText: true })).items.map(item => item.value.url)).toStrictEqual(["d"])
})

it("cache TTL and cleanup retain expired Insight snapshots", async ({ cache, db }) => {
  await db.putCache("insight-snapshot:test", [{ key: "old", value: null }], 1, 1)
  await db.putCache("normal", [{ key: "old", value: "expired" }], 1, 1)
  await db.putCache("normal", [{ key: "__proto__", value: { ok: true } }])
  expect((await db.getCache("normal", ["old"])).entries.old).toBeUndefined()
  expect(Object.getOwnPropertyDescriptor((await db.getCache("normal", ["__proto__"])).entries, "__proto__")!.value.value).toStrictEqual({ ok: true })
  expect((await db.getCache("insight-snapshot:test", ["old"], true)).entries.old!.value).toBeNull()
  const rows = await cache.client.query("SELECT namespace FROM cache_entries").all()
  expect(rows).toHaveLength(2)
})

it("search filtering preserves repeated scopes, deduplication, time bounds and pagination", async ({ db }) => {
  const time = 1700000000000
  await db.retain("worker", retained(time, [
    { url: "shared", title: "Agent shared", publishedAt: time },
    { url: "one", title: "Agent one", publishedAt: time + 1 },
    { url: "excluded", title: "Different topic", publishedAt: time + 3 },
  ], { stream: 1 }))
  await db.retain("worker", retained(time + 10, [
    { url: "shared", title: "Agent shared", publishedAt: time + 2 },
    { url: "two", title: "Agent two", publishedAt: time + 3 },
  ], { stream: 2 }))
  const cards = searchCards([{ stream: 1 }, { stream: 1 }, { stream: 2 }])
  const query = { keyword: "agent", limit: 50 }
  const urls = (items: Awaited<ReturnType<Database["search"]>>["items"]) => items.map(item => [item.cardId, item.value.url])
  expect(urls((await db.search(cards, query)).items)).toStrictEqual([
    ["scope-2", "two"],
    ["scope-2", "shared"],
    ["scope-0", "one"],
    ["scope-1", "one"],
    ["scope-0", "shared"],
    ["scope-1", "shared"],
  ])
  expect(urls((await db.search(cards, { ...query, deduplicateBy: "url", offset: 1, limit: 2 })).items)).toStrictEqual([["scope-2", "shared"], ["scope-0", "one"]])
  expect(urls((await db.search(cards, { ...query, deduplicateBy: "title", descending: false, from: time + 1, to: time + 2 })).items)).toStrictEqual([["scope-0", "one"], ["scope-2", "shared"]])
})

it("schema mismatch fails closed without mutating version", async ({ history, path }) => {
  for (const version of [17, 18, 19, 20, 22]) {
    await history.client.query("UPDATE schema_metadata SET version = ?").run(version)
    await expect(Database.open(path, { readonly: true })).rejects.toThrow(new RegExp(`version ${version}`))
    expect((await history.client.query<{ version: number }, []>("SELECT version FROM schema_metadata").get())!.version).toBe(version)
  }
  history.client.query("UPDATE schema_metadata SET version = ?").run(SCHEMA_VERSION)
})

it("history readers see committed data while the writer transaction is open", async ({ history, db }) => {
  await db.retain("worker", retained(1000, [{ url: "a", title: "Original" }]))
  history.client.exec("BEGIN IMMEDIATE; UPDATE history_datasets SET observation_count = 99")
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const reading = await Promise.race([db.query({ type: "datasets" }), new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error("Reader waited for uncommitted writer")), 1000)
    })])
    expect(reading.datasets[0]!.observationCount).toBe(1)
  } finally {
    clearTimeout(timer)
    history.client.exec("COMMIT")
  }
  expect((await db.query({ type: "datasets" })).datasets[0]!.observationCount).toBe(99)
})

it("background search readers recover from errors and observe committed writes", async ({ history, db }) => {
  const cards = searchCards([{}])
  await db.retain("worker", retained(1000, [{ url: "a", title: "Original" }]))
  expect((await db.search(cards, { keyword: "", limit: 50 })).items[0]!.value.title).toBe("Original")
  await expect(db.search(cards, { limit: 0 })).rejects.toThrow(/limit/)
  history.client.exec(`BEGIN IMMEDIATE; UPDATE history_search_items SET title_folded = 'changed', value_json = '{"title":"Changed","url":"a"}'`)
  try {
    expect((await db.search(cards, { keyword: "", limit: 50 })).items[0]!.value.title).toBe("Original")
  } finally {
    history.client.exec("COMMIT")
  }
  const results = await Promise.all(Array.from({ length: 8 }, () => db.search(cards, { keyword: "changed", limit: 50 })))
  expect.assert(results.every(result => result.items[0]!.value.title === "Changed"))
})

it("large scoped searches leave the event loop responsive", async ({ db }) => {
  await db.retain("worker", retained(1000, Array.from({ length: 100 }, (_, i) => ({ url: String(i), title: `Item ${i}` }))))
  const card = searchCards([{}])[0]!
  await db.search([card], { deduplicateBy: "url", limit: 1 })
  const cards = Array.from({ length: 1000 }, (_, i) => ({ ...card, cardId: `alias-${i}` }))
  let settled = false
  const searching = db.search(cards, { deduplicateBy: "url", limit: 1 }).finally(() => {
    settled = true
  })
  try {
    await new Promise(resolve => setTimeout(resolve, 10))
    expect(settled, "The query completed before the event loop could service its timer").toBe(false)
  } finally {
    expect((await searching).items).toHaveLength(1)
  }
})

it("fTS triggers preserve updates, deletes and quoted Unicode substrings", async ({ history, db }) => {
  const cards = searchCards([{}, { stream: "other" }])
  const title = "模型\"新闻😀"
  await db.retain("worker", retained(1000, [{ url: "a", title }]))
  for (const keyword of ["型\"新", "新闻😀", "模型", "😀"]) {
    expect((await db.search(cards, { keyword, limit: 10 })).items.map(item => item.value.title)).toStrictEqual([title])
  }
  await db.retain("worker", retained(2000, [{ url: "a", title: "Changed headline" }]))
  expect((await db.search(cards, { keyword: "型\"新", limit: 10 })).items).toHaveLength(0)
  expect((await db.search(cards, { keyword: "changed", limit: 10 })).items).toHaveLength(1)
  history.client.run("DELETE FROM history_search_items")
  expect((await db.search(cards, { keyword: "changed", limit: 10 })).items).toHaveLength(0)
})

it("rejects unsupported schema versions without changing history or retaining its lock", async ({ path }) => {
  const unsupported = new SQLite(path, { create: true })
  unsupported.exec("CREATE TABLE schema_metadata (id INTEGER PRIMARY KEY, version INTEGER, created_at INTEGER); INSERT INTO schema_metadata VALUES (1, 22, 0)")
  unsupported.close()
  const before = await readFile(path)
  for (let attempt = 0; attempt < 2; attempt++) {
    await expect(Database.open(path, { create: true })).rejects.toThrow(/version 22/)
    expect(await readFile(path)).toStrictEqual(before)
  }
})

it("indexes readable title segments and retains their entity facts", async ({ db }) => {
  const title = [{ id: "package:vue", name: "Vue", url: "https://vuejs.org/" }, "3.6 released"]
  await db.retain("worker", retained(1000, [{ url: "release", title }]))
  for (const keyword of ["vue", "3.6 released", "vue · 3.6"]) {
    const result = await db.search(searchCards([{}]), { keyword, limit: 10 })
    expect(result.items[0]?.value.title).toEqual(title)
  }
  expect((await db.search(searchCards([{}]), { keyword: "package:vue", limit: 10 })).items).toHaveLength(0)
})
