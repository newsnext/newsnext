import { sql } from "drizzle-orm"
import { check, index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core"

export const schemaMetadata = sqliteTable("schema_metadata", {
  id: integer("id").primaryKey().notNull(),
  version: integer("version").notNull(),
  createdAt: integer("created_at").notNull(),
}, t => [check("singleton", sql`${t.id} = 1`)])
export const datasets = sqliteTable("history_datasets", {
  id: text("id").primaryKey().notNull(),
  workerId: text("worker_id").notNull(),
  sourceId: text("source_id").notNull(),
  sourceVersion: integer("source_version").notNull(),
  providerId: text("provider_id").notNull(),
  paramsJson: text("params_json").notNull(),
  lastObservedAt: integer("last_observed_at").notNull(),
  observationCount: integer("observation_count").notNull().default(0),
}, t => [uniqueIndex("dataset_identity").on(t.workerId, t.sourceId, t.sourceVersion, t.paramsJson)])
export const items = sqliteTable("history_items", {
  id: integer("id").primaryKey(),
  providerId: text("provider_id").notNull(),
  url: text("url").notNull(),
}, t => [uniqueIndex("item_identity").on(t.providerId, t.url)])
export const contents = sqliteTable("history_contents", {
  id: integer("id").primaryKey(),
  itemId: integer("item_id").notNull().references(() => items.id),
  fingerprint: text("fingerprint").notNull().unique(),
  valueJson: text("value_json").notNull(),
})
export const metrics = sqliteTable("history_metrics", {
  id: integer("id").primaryKey(),
  fingerprint: text("fingerprint").notNull().unique(),
  valueJson: text("value_json").notNull(),
})
export const snapshots = sqliteTable("history_snapshots", {
  id: integer("id").primaryKey(),
  fingerprint: text("fingerprint").notNull().unique(),
  itemCount: integer("item_count").notNull(),
}, t => [check("nonnegative_count", sql`${t.itemCount} >= 0`)])
export const snapshotItems = sqliteTable("history_snapshot_items", {
  snapshotId: integer("snapshot_id").notNull().references(() => snapshots.id),
  position: integer("position").notNull(),
  contentId: integer("content_id").notNull().references(() => contents.id),
}, t => [primaryKey({ columns: [t.snapshotId, t.position] }), check("positive_position", sql`${t.position} > 0`)])
export const metricSnapshots = sqliteTable("history_metric_snapshots", {
  id: integer("id").primaryKey(),
  fingerprint: text("fingerprint").notNull().unique(),
})
export const metricSnapshotItems = sqliteTable("history_metric_snapshot_items", {
  snapshotId: integer("snapshot_id").notNull().references(() => metricSnapshots.id),
  position: integer("position").notNull(),
  metricId: integer("metric_id").notNull().references(() => metrics.id),
}, t => [primaryKey({ columns: [t.snapshotId, t.position] }), check("positive_position", sql`${t.position} > 0`)])
export const observations = sqliteTable("history_observations", {
  id: integer("id").primaryKey(),
  datasetId: text("dataset_id").notNull().references(() => datasets.id, { onDelete: "cascade" }),
  observedAt: integer("observed_at").notNull(),
  sourceVersion: integer("source_version").notNull(),
  kind: text("kind", { enum: ["list", "ranking", "timeline"] }).notNull(),
  metadataJson: text("metadata_json"),
  snapshotId: integer("snapshot_id").notNull().references(() => snapshots.id),
  metricSnapshotId: integer("metric_snapshot_id").notNull().references(() => metricSnapshots.id),
}, t => [uniqueIndex("observation_identity").on(t.datasetId, t.observedAt)])
export const searchItems = sqliteTable("history_search_items", {
  logicalStreamKey: text("logical_stream_key").notNull(),
  url: text("url").notNull(),
  titleFolded: text("title_folded").notNull(),
  textFolded: text("text_folded").notNull(),
  publishedAt: integer("published_at"),
  observedAt: integer("observed_at").notNull(),
  valueJson: text("value_json").notNull(),
}, t => [primaryKey({ columns: [t.logicalStreamKey, t.url] })])
export const collectionPolicies = sqliteTable("collection_policies", {
  streamKey: text("stream_key").primaryKey().notNull(),
  stateJson: text("state_json").notNull(),
})
export const collectionBindings = sqliteTable("collection_bindings", {
  requestKey: text("request_key").primaryKey().notNull(),
  streamKey: text("stream_key").notNull(),
})
export const cacheEntries = sqliteTable("cache_entries", {
  namespace: text("namespace").notNull(),
  key: text("key").notNull(),
  createdAt: integer("created_at").notNull(),
  expiresAt: integer("expires_at"),
  valueJson: text("value_json").notNull(),
}, t => [primaryKey({ columns: [t.namespace, t.key] }), index("cache_expiration").on(t.expiresAt)])
