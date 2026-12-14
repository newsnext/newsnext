CREATE TABLE schema_metadata (id INTEGER PRIMARY KEY NOT NULL CHECK(id = 1), version INTEGER NOT NULL, created_at INTEGER NOT NULL);

CREATE TABLE history_datasets (
    dataset_key INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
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

CREATE TABLE history_dictionaries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_id TEXT NOT NULL UNIQUE,
    dictionary BLOB NOT NULL
);

CREATE TABLE history_contents (
    id INTEGER PRIMARY KEY,
    item_id INTEGER NOT NULL REFERENCES history_items(id),
    fingerprint BLOB NOT NULL UNIQUE CHECK(typeof(fingerprint)='blob' AND length(fingerprint)=32),
    observed_id TEXT,
    observed_url TEXT,
    published_at INTEGER,
    payload BLOB NOT NULL CHECK(typeof(payload) IN ('text','blob'))
);

CREATE TABLE history_metrics (
    id INTEGER PRIMARY KEY,
    fingerprint BLOB NOT NULL UNIQUE CHECK(typeof(fingerprint)='blob' AND length(fingerprint)=32),
    value_json TEXT NOT NULL
);

CREATE TABLE history_snapshots (
    id INTEGER PRIMARY KEY,
    fingerprint BLOB NOT NULL UNIQUE CHECK(typeof(fingerprint)='blob' AND length(fingerprint)=32),
    item_count INTEGER NOT NULL CHECK (item_count >= 0)
);

CREATE TABLE history_snapshot_items (
    snapshot_id INTEGER NOT NULL REFERENCES history_snapshots(id),
    position INTEGER NOT NULL CHECK (position > 0),
    content_id INTEGER NOT NULL REFERENCES history_contents(id),
    PRIMARY KEY (snapshot_id, position)
) WITHOUT ROWID;

CREATE TABLE history_metric_snapshots (
    id INTEGER PRIMARY KEY,
    fingerprint BLOB NOT NULL UNIQUE CHECK(typeof(fingerprint)='blob' AND length(fingerprint)=32)
);

CREATE TABLE history_metric_snapshot_items (
    snapshot_id INTEGER NOT NULL REFERENCES history_metric_snapshots(id),
    position INTEGER NOT NULL CHECK (position > 0),
    metric_id INTEGER NOT NULL REFERENCES history_metrics(id),
    PRIMARY KEY (snapshot_id, position)
) WITHOUT ROWID;

CREATE TABLE history_metadata (
    id INTEGER PRIMARY KEY,
    value_json TEXT NOT NULL UNIQUE
);

CREATE TABLE history_observations (
    id INTEGER PRIMARY KEY,
    dataset_id INTEGER NOT NULL REFERENCES history_datasets(dataset_key) ON DELETE CASCADE,
    observed_at INTEGER NOT NULL,
    feed_version INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('list', 'ranking', 'timeline')),
    metadata_id INTEGER REFERENCES history_metadata(id),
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

CREATE TABLE history_streams (
    id INTEGER PRIMARY KEY,
    logical_stream_key TEXT NOT NULL UNIQUE
);

CREATE TABLE history_search_items (
    id INTEGER PRIMARY KEY,
    stream_id INTEGER NOT NULL REFERENCES history_streams(id),
    item_key TEXT NOT NULL,
    url TEXT NOT NULL,
    title_folded TEXT NOT NULL,
    text_folded TEXT NOT NULL,
    published_at INTEGER,
    observed_at INTEGER NOT NULL,
    content_id INTEGER NOT NULL REFERENCES history_contents(id),
    metric_id INTEGER REFERENCES history_metrics(id),
    UNIQUE (stream_id, item_key)
);
CREATE INDEX history_search_time ON history_search_items(stream_id, published_at DESC, observed_at DESC, url);
CREATE INDEX history_search_scan ON history_search_items(stream_id, title_folded, published_at, observed_at, url);

CREATE VIRTUAL TABLE history_search_fts USING fts5(text_folded, content='history_search_items', content_rowid='rowid', tokenize='trigram', detail=none, columnsize=0);
CREATE TRIGGER history_search_insert AFTER INSERT ON history_search_items BEGIN
  INSERT INTO history_search_fts(rowid, text_folded) VALUES (new.rowid, new.text_folded);
END;
CREATE TRIGGER history_search_delete AFTER DELETE ON history_search_items BEGIN
  INSERT INTO history_search_fts(history_search_fts, rowid, text_folded) VALUES ('delete', old.rowid, old.text_folded);
END;
CREATE TRIGGER history_search_update AFTER UPDATE ON history_search_items
WHEN old.rowid != new.rowid OR old.text_folded != new.text_folded
BEGIN
  INSERT INTO history_search_fts(history_search_fts, rowid, text_folded) VALUES ('delete', old.rowid, old.text_folded);
  INSERT INTO history_search_fts(rowid, text_folded) VALUES (new.rowid, new.text_folded);
END;

CREATE TABLE storage_hours_v1 (
    kind TEXT NOT NULL,
    owner TEXT NOT NULL,
    hour INTEGER NOT NULL,
    weight INTEGER NOT NULL,
    PRIMARY KEY (kind, owner, hour)
) WITHOUT ROWID;
