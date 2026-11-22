-- Schema-v22 baseline for initializing new databases; maintained by this CLI.
CREATE TABLE schema_metadata (id INTEGER PRIMARY KEY NOT NULL CHECK(id = 1), version INTEGER NOT NULL, created_at INTEGER NOT NULL);

    CREATE TABLE history_datasets (
        id TEXT PRIMARY KEY NOT NULL,
        worker_id TEXT NOT NULL,
        feed_id TEXT NOT NULL,
        feed_version INTEGER NOT NULL,
        source_id TEXT NOT NULL,
        params_json TEXT NOT NULL,
        last_observed_at INTEGER NOT NULL,
        observation_count INTEGER NOT NULL DEFAULT 0,
        UNIQUE (worker_id, feed_id, feed_version, params_json)
    );

    CREATE INDEX history_datasets_page
        ON history_datasets (last_observed_at DESC, id);
    CREATE INDEX history_datasets_feed
        ON history_datasets (
            worker_id, feed_id, feed_version, last_observed_at DESC, id
        );
    CREATE INDEX history_datasets_source
        ON history_datasets (source_id, last_observed_at DESC, id);

    CREATE TABLE collection_policies (
        stream_key TEXT PRIMARY KEY NOT NULL,
        state_json TEXT NOT NULL
    );
    CREATE TABLE collection_bindings (
        request_key TEXT PRIMARY KEY NOT NULL,
        stream_key TEXT NOT NULL
    );

CREATE TABLE history_items (
    id INTEGER PRIMARY KEY,
    source_id TEXT NOT NULL,
    url TEXT NOT NULL,
    identity_key TEXT NOT NULL,
    UNIQUE (source_id, identity_key)
);

CREATE TABLE history_contents (
    id INTEGER PRIMARY KEY,
    item_id INTEGER NOT NULL REFERENCES history_items(id),
    fingerprint TEXT NOT NULL UNIQUE,
    value_json TEXT NOT NULL
);

CREATE TABLE history_metrics (
    id INTEGER PRIMARY KEY,
    fingerprint TEXT NOT NULL UNIQUE,
    value_json TEXT NOT NULL
);

CREATE TABLE history_snapshots (
    id INTEGER PRIMARY KEY,
    fingerprint TEXT NOT NULL UNIQUE,
    item_count INTEGER NOT NULL CHECK (item_count >= 0)
);

CREATE TABLE history_snapshot_items (
    snapshot_id INTEGER NOT NULL REFERENCES history_snapshots(id),
    position INTEGER NOT NULL CHECK (position > 0),
    content_id INTEGER NOT NULL REFERENCES history_contents(id),
    PRIMARY KEY (snapshot_id, position)
);

CREATE TABLE history_metric_snapshots (
    id INTEGER PRIMARY KEY,
    fingerprint TEXT NOT NULL UNIQUE
);

CREATE TABLE history_metric_snapshot_items (
    snapshot_id INTEGER NOT NULL REFERENCES history_metric_snapshots(id),
    position INTEGER NOT NULL CHECK (position > 0),
    metric_id INTEGER NOT NULL REFERENCES history_metrics(id),
    PRIMARY KEY (snapshot_id, position)
);

CREATE TABLE history_observations (
    id INTEGER PRIMARY KEY,
    dataset_id TEXT NOT NULL REFERENCES history_datasets(id) ON DELETE CASCADE,
    observed_at INTEGER NOT NULL,
    feed_version INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('list', 'ranking', 'timeline')),
    metadata_json TEXT,
    input_hash BLOB NOT NULL,
    snapshot_id INTEGER NOT NULL REFERENCES history_snapshots(id),
    metric_snapshot_id INTEGER NOT NULL REFERENCES history_metric_snapshots(id),
    UNIQUE (dataset_id, observed_at)
);


CREATE TABLE card_snapshots (
    change_revision INTEGER PRIMARY KEY AUTOINCREMENT,
    card_id TEXT NOT NULL UNIQUE,
    scope_id TEXT NOT NULL,
    card_created_at INTEGER NOT NULL,
    snapshot_json TEXT NOT NULL,
    observation_id INTEGER NOT NULL REFERENCES history_observations(id)
);

CREATE TABLE history_search_items (
    logical_stream_key TEXT NOT NULL,
    item_key TEXT NOT NULL,
    url TEXT NOT NULL,
    title_folded TEXT NOT NULL,
    text_folded TEXT NOT NULL,
    published_at INTEGER,
    observed_at INTEGER NOT NULL,
    value_json TEXT NOT NULL,
    PRIMARY KEY (logical_stream_key, item_key)
);
CREATE INDEX history_search_time ON history_search_items(logical_stream_key, published_at DESC, observed_at DESC, url);
CREATE INDEX history_search_scan ON history_search_items(logical_stream_key, title_folded, published_at, observed_at, url);
CREATE INDEX history_search_full_text_scan ON history_search_items(logical_stream_key, text_folded, published_at, observed_at, url);

CREATE VIRTUAL TABLE history_search_fts USING fts5(title_folded, text_folded, content='history_search_items', content_rowid='rowid', tokenize='trigram');
CREATE TRIGGER history_search_insert AFTER INSERT ON history_search_items BEGIN
  INSERT INTO history_search_fts(rowid, title_folded, text_folded) VALUES (new.rowid, new.title_folded, new.text_folded);
END;
CREATE TRIGGER history_search_delete AFTER DELETE ON history_search_items BEGIN
  INSERT INTO history_search_fts(history_search_fts, rowid, title_folded, text_folded) VALUES ('delete', old.rowid, old.title_folded, old.text_folded);
END;
CREATE TRIGGER history_search_update AFTER UPDATE ON history_search_items BEGIN
  INSERT INTO history_search_fts(history_search_fts, rowid, title_folded, text_folded) VALUES ('delete', old.rowid, old.title_folded, old.text_folded);
  INSERT INTO history_search_fts(rowid, title_folded, text_folded) VALUES (new.rowid, new.title_folded, new.text_folded);
END;
