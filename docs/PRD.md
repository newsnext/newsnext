# NewsNext Product Requirements

Status: product direction and acceptance criteria. The baseline below reflects
repository code reviewed on 2026-09-08; requirements are not a claim that every
workflow has passed end-to-end acceptance.

## Product definition

Feeds acquire data; Insights query, transform, and analyze it. LiveCards
carry configured Feeds, while LiveWidgets carry configured Insights and
their views.

NewsNext is an agent-programmable Board powered by stable data streams. Users
follow a subject through configured Feeds; agents operate the same typed
Actions to discover Feeds, organize LiveCards, and work with retained evidence.

Each Board has two views:

- **Now Layer:** one independent LiveCard per LiveCard, with shared reading,
  configuration, status, and refresh behavior.
- **Next Layer:** personalized Widgets that combine selected Board streams into
  useful views or derived results. Composition preserves each input's identity.

A Feed acquires and normalizes data. A LiveCard gives that configuration a
stable identity and retained history scope. A Board owns LiveCards and Widget
placements. An Observation records sampled data at its actual fetch time.
A Widget presents selected inputs or a saved derived result.

## Product boundaries

- Reuse registered Feeds and existing LiveCards before adding coverage.
  Personalized Feed authoring remains an expert capability. Report gaps rather
  than silently installing new collection logic.
- Preserve Feed boundaries in Now Layer. Next Layer may combine streams, but
  derived or reconciled values must not overwrite original observations.
- Widgets declare inputs; their rendering must not hide a crawler, read browser
  credentials, or execute Feeds. Opening a materialized Widget reads its saved
  result without rerunning collection or processing.
- Human and agent operations share validation and persistence rules. Ephemeral
  exploration must not silently become a permanent Board or permission grant.
- Claims identify inputs, observation windows, transformations, and limitations.
  Missing from a sample does not mean deleted; observation time is not publication
  time; ranking movement alone does not prove popularity or cause.
- Reading, collection, History and local Insight snapshots use the application
  daemon. Browser capabilities are required only for acquisition that uses them.

Implementation boundaries live in [Application Architecture](APPLICATION_ARCHITECTURE.md)
and [Feed Architecture](SOURCE_ARCHITECTURE.md). Future analytical processing
is defined in [Data Stream Architecture](DATA_STREAM_ARCHITECTURE.md). Keep API
schemas, transport details, and command syntax in those references and the
[CLI command reference](../skills/newsnext-sdk/references/commands.md).

## Implemented baseline and remaining gaps

| Area | Current implementation | Remaining product work |
| --- | --- | --- |
| Feeds | Configuration-directory Feeds, structured/custom loaders, parameters, Radar, permissions, secrets, validation, and CLI diagnostics | Versioned maintenance grants, repair/rollback, dependency health |
| Workspace | The daemon persists Boards, LiveCards, Widgets and portable Settings; browser clients read authoritative state; browser selection and fallback are automatic | Broader connection health UX |
| Now Layer | Independent LiveCards, daemon-owned snapshots, protected refresh, generic fallback when Sources disappear | Preserve this contract as collection and Widgets expand |
| Automatic collection | Daemon schedules all Workspace LiveCards on a fixed ten-minute cadence, shares equivalent history-scoped streams, and retains observations | Explicit retention controls, real-trace evaluation, broader health UX |
| History | SQLite datasets, observation reads/comparisons, and collection policy persistence | Retention/compaction, richer task attribution and provenance |
| Next Layer | Board-owned Widget layouts and scopes, local manifests/assets, sandboxed iframe rendering, on-demand data computation, and request protection caching | Full discovery/preview/maintenance workflow, reusable transformations and templates |
| Code Widgets | Local iframe assets with host-controlled data delivery | Reviewed executable updates, resource budgets, version history, rollback, and broader acceptance testing |
| Diagnostics | Development panels expose collection state, observation counts, failures, and shared streams through subscriptions | Production-facing health and evidence inspection |

## Storage and refresh contract

| Data | Owner |
| --- | --- |
| Boards, LiveCards, Widget placement/scope, portable Settings | Daemon-owned workspace.json |
| Browser sessions and extension permissions | Connected browser extension |
| Declared Feed secrets | Browser reads and daemon-local cache, scoped by Source and browser |
| Device UI preferences | Browser local storage |
| Current Feed snapshots | Daemon-owned replaceable Feed snapshot |
| History, collection policies, Insight data caches | Daemon-owned local SQLite databases |
| Local Insight manifests and assets | Application configuration Insight directory |

Development and production default to `~/.config/newsnext.dev/` and
`~/.config/newsnext/`. Each contains `newsnext.history.db`,
`newsnext.cache.db`, and `insights/`; runtime
configuration owns environment selection and explicit overrides. Database access
is daemon-only and requires no cloud account. Browser Workspace data is not moved
into the database.

Foreground reads refresh the current cache without directly inserting History.
Automatic daemon collection retains fresh
results, including unchanged content. It may retain a cached foreground result
at its original fetch time; dataset/timestamp uniqueness prevents duplicates.
Widget data is computed when viewed or manually refreshed, with 60-second
request protection; it has no separate background schedule.

## User and agent workflows

1. Inspect a goal and existing Board context; discover reusable Feeds and explain
   coverage before configuring LiveCards.
2. Browse current results independently, inspect parameters and permissions, and
   recover from an unavailable selected browser without losing Board membership.
3. Select one, several, or all Board LiveCards for a Widget. Preview inputs,
   processing, warnings, and proposed layout before saving when that workflow is
   available; saving must not grant unrelated authority.
4. Inspect freshness, supporting observations, transformations, and failures.
   Keep failed Widgets editable/removable and failures local to their Widget.
5. Propose coverage or configuration improvements without silently expanding
   permissions or rewriting evidence.

Examples include topic groups, change tracking, comparisons, contradiction
analysis, summaries, forecasts, and recurring reports. These are not a closed
Widget taxonomy. Future direct Widgets may read declared stored inputs in the UI;
the current materialized path reads daemon Snapshots.

## Permissions and recovery

The product requires explicit user approval for new hosts, secrets, materially
expanded/private collection, untrusted executable Feeds, expanded Widget
capabilities, and destructive durable-data operations. A narrow maintenance grant
may allow reversible selector or mapping repairs within existing authority.
Automated changes must remain inspectable and versioned.

Stream inspection should explain purpose, Feed/version, parameter overrides,
permission requirements without secret values, latest success/failure, and
consumers. Forecasts additionally expose assumptions and uncertainty. Templates
create Board-owned configuration instead of shared mutable state.

## Functional Requirements and Acceptance Criteria

### Storage and runtime requirements

| ID | Requirement | Acceptance criteria |
| --- | --- | --- |
| DAT-01 | The desktop daemon is the only process that opens the product database | Browser extensions and CLI clients can read and mutate durable state only through validated daemon operations |
| DAT-02 | Development and production use separate directories | Development operations use `~/.config/newsnext.dev`; production uses `~/.config/newsnext`; an automated test proves the paths remain isolated |
| DAT-03 | Daemon-owned Workspace is shared across Web clients | The daemon persists Workspace and broadcasts updates to connected Web clients; Workspace mutations are revisioned and atomically persisted to workspace.json |
| DAT-04 | Database setup is local-first | First launch creates the local databases without a cloud account, remote connection, or network access |
| DAT-05 | Schema initialization is atomic | The daemon creates the complete current schema transactionally before accepting requests and refuses incompatible versions |
| DAT-06 | Durable daemon mutations are transactional | A failed Widget, observation, or task mutation leaves no partially updated durable state |
| DAT-07 | Concurrent clients use one ordered writer | Independent bounded-wait reads remain available while the daemon serializes immediate write transactions and returns structured busy errors instead of hanging |
| DAT-08 | Now Layer does not create implicit History | Feed previews do not retain history. Saved-card loads and automatic collection retain normalized observations at their original fetch time |
| DAT-09 | Next Layer background work is Agent-owned | Insight query results commit as one revisioned Snapshot; stronger task/input/output atomicity remains target scope; opening Next Layer performs no implicit refresh or transformation |
| DAT-10 | The daemon owns Feed execution | Browser extensions provide fetch, request rules, declared credential reads and Radar inspection; Settings selects the browser used by every Feed |
| DAT-11 | Credentials remain outside presentation and retained content | Browser session access stays in the extension. Declared secrets pass only to daemon Feed execution and its local callbacks/cache; they never enter UI responses, logs or materialized history |
| DAT-12 | Database failures are diagnosable | CLI status and errors distinguish missing files, schema initialization failure, incompatible schema, lock contention, corruption, disk exhaustion, and unavailable browser Fetch authority |
| DAT-13 | Bun SQLite usage follows the official specification | Every SQLite API and behavior used by production code is traceable through `https://bun.com/docs/runtime/sqlite`; undocumented assumptions are rejected during review |

### Board and Layer requirements

| ID | Requirement | Acceptance criteria |
| --- | --- | --- |
| BRD-01 | A Board exposes Now Layer and Next Layer as two views of one context | Switching Layers preserves the Board identity, route context, and selection |
| BRD-02 | Both Layers consume canonical LiveCard state | Opening or rendering Next Layer does not create a second LiveCard or presentation-only Feed execution |
| BRD-03 | Board deletion and other destructive changes remain explicit | The UI or Agent receives confirmation before durable Board data is deleted |
| BRD-04 | A Board persists its default Layer | Reopening a custom Board starts in its saved Now or Next Layer without changing its Board or LiveCard data |

### Now Layer requirements

| ID | Requirement | Acceptance criteria |
| --- | --- | --- |
| NOW-01 | One LiveCard is shown through one independent LiveCard placement in a Board | Items from another LiveCard are never merged into that LiveCard's result |
| NOW-02 | All Feeds use the shared LiveCard model | Feed metadata and inline templates can vary content, but shared LiveCard identity, status, configuration, and interactions remain available |
| NOW-03 | Next Layer personalization does not mutate Now Layer structure | Adding, editing, moving, or deleting a Widget leaves Now Layer LiveCard composition unchanged |
| NOW-04 | Visible Now Layer content refreshes as current data | Viewing an active Board may refresh stale LiveCards and replace their cache without directly writing History |
| NOW-05 | Now Layer remains cache-only | Clearing the cache removes current results but never deletes durable Board, Widget, Agent task, or retained Next Layer data |

### Next Layer and Widget requirements

| ID | Requirement | Acceptance criteria |
| --- | --- | --- |
| NXT-01 | A Board persists its Next Layer Widget composition | Widget identity, type, configuration, position, size, and dependencies survive extension restart |
| NXT-02 | A Widget can consume one, several, or all Board LiveCards | The saved input specification uses stable LiveCard identities and rejects unavailable or out-of-scope inputs |
| NXT-03 | A Widget can consume current results, observation ranges, and supported derived data | Each input declares its kind, dataset scope, time scope, and completeness state |
| NXT-04 | A Widget can create an open-ended derived result | The runtime is extensible beyond the initial built-in categories without changing the Board or Now Layer data model |
| NXT-05 | A Widget exposes provenance | The user or Agent can inspect input LiveCards, observation window, transformation version, warnings, and last computation time |
| NXT-06 | A Widget isolates failures | One failed transformation or renderer exposes a local error state and does not prevent other LiveCards or Widgets from working |
| NXT-07 | Corrected or reconciled values remain derived | Widget processing never silently changes stored Feed results or historical observations |
| NXT-08 | Widgets expose useful runtime states | Empty, loading, stale, partial, failed, and ready states are distinguishable and accessible |
| NXT-09 | Widget layout is personalized without becoming a separate Board | The layout belongs to the current Board's Next Layer and retains that Board identity |
| NXT-10 | A Widget declares direct or materialized execution | Direct Widgets read selected stored inputs in the UI; materialized Widgets display an Agent-produced persisted result without rerunning its refresh or transformation on open |
| NXT-11 | Background refresh belongs to an Agent task | A task records its schedule, last attempt, last success, failure, retained inputs, and next eligible run independently of whether Next Layer is open |

### Agent and CLI requirements

| ID | Requirement | Acceptance criteria |
| --- | --- | --- |
| AGT-01 | The Agent can discover Widget capabilities | The CLI returns stable operation names, descriptions, and machine-readable input and output schemas |
| AGT-02 | The Agent can inspect Board data before authoring an Insight | Queries expose a requested Board, available LiveCards, fields, observations, existing Widgets, and dependency health |
| AGT-03 | The Agent can preview before persistence | A preview returns the proposed result, provenance, warnings, and resource failures without modifying the Board |
| AGT-04 | The Agent can create, update, order, and delete Widgets | CLI changes use canonical Actions, validate at runtime, persist once, and propagate to open UI pages |
| AGT-05 | Agent changes are inspectable | Each durable Agent-created Widget, task, or derived dataset records its origin, version, configuration, and update time |
| AGT-06 | The Agent reuses existing capabilities | Before requesting new collection coverage or creating derived data, discovery identifies suitable registered Feeds, LiveCards, transformations, or templates |
| AGT-07 | The Agent sees one environment-specific data model | Dev CLI queries use the dev database and production App queries use the production database without browser-profile-specific results |

### Feed lifecycle requirements

| ID | Requirement | Acceptance criteria |
| --- | --- | --- |
| SRC-01 | The Agent discovers registered Feeds before configuring coverage | Discovery returns stable identities, capabilities, parameters, permissions, health, and supported environments |
| SRC-02 | Feed execution returns structured diagnostics | Diagnostics cover fields, stable identity, duplicates, pagination, domains, permissions, secrets, result size, and security limits where applicable |
| SRC-03 | LiveCard creation uses an approved registered Feed | The default product workflow cannot silently install or generate a personalized Feed |
| SRC-04 | Material authority changes require approval | New host permissions, secrets, private data, executable logic, or expanded collection scope cannot be granted silently |
| SRC-05 | Installed streams expose health | Latest success, latest failure, Feed version, configuration, schedule, warnings, and dependent Widgets are inspectable |
| SRC-06 | Maintenance is versioned and reversible | Automated repair is limited by the maintenance grant and retains the previous working version for rollback |

### Provenance and claim requirements

| ID | Requirement | Acceptance criteria |
| --- | --- | --- |
| PRV-01 | Every derived result identifies its evidence scope | Input datasets, LiveCard identities, observation coverage, transformation, and completeness warnings are available |
| PRV-02 | The product distinguishes fact from interpretation | Direct observation changes, Agent inference, reconciliation, and forecast are labeled as different result kinds |
| PRV-03 | Forecasts communicate uncertainty | A forecast includes assumptions, confidence or range, evidence window, and conditions that could change it |
| PRV-04 | Sparse or partial data is not presented as continuous coverage | The Widget surfaces sampling gaps and relevant repository completeness warnings |

## Quality requirements

- Keep Board interaction responsive: bound computation, virtualize expensive
  lists, isolate failures, and avoid hidden subscriptions or duplicate execution.
  See [Performance Guideline](PERFORMANCE_GUIDELINE.md).
- Initialize schemas before serving database requests, reject unknown
  newer schemas, and never acknowledge partial durable writes. Retention and
  cache cleanup remain separate operations.
- Restrict Widget data/capabilities and require explicit CPU, memory, time,
  storage, and output budgets before treating arbitrary code as a general runtime.
  No undeclared network access or direct credentials.
- Keep diagnostic bodies opt-in. Local database protection currently relies on
  platform file permissions and operating-system disk protection; cloud sync and
  application-managed encryption are not prerequisites.
- Support keyboard operation, semantic labels, and non-color status cues.
  Layer navigation preserves Board context and scroll state. Empty and failed
  states must explain the next useful action.
- Version durable schemas and executable changes. Shared behavior must consume
  canonical contracts rather than browser- or CLI-specific copies.

## Delivery priorities

| Priority | Increment | Exit evidence |
| --- | --- | --- |
| P0 | Complete Widget discovery, preview, mutation, input inspection, and failure recovery around the existing local Widget foundation | Applicable NXT, AGT, and PRV criteria pass through UI and CLI; Now Layer stays independent |
| P1 | Stream maintenance, retention controls, health, and versioned repair | SRC criteria pass with permission review, rollback, and explicit coverage limits |
| P1 | Reusable typed transformations, derived datasets, Board/Widget templates | Multiple consumers reuse outputs with transitive provenance and compatible migrations |
| P2 | General restricted code Widget workflow | Capability denial, resource exhaustion, upgrade, failure containment, and rollback verified |

Do not reimplement the existing daemon, collection, or Widget foundations as
future phases. Extend them while preserving the acceptance criteria above.

## Measurement

Set numerical targets after measuring the implemented baseline. Track time to a
useful Board, Feed/LiveCard reuse, repeat Widget use, multi-stream usefulness,
scheduled-run health, repair time, and completeness of derived provenance.
Unauthorized authority changes, presentation-only Feed executions, cross-browser
acknowledged mutation loss, and development/production crossover must remain zero.
Distinguish direct foreground History writes from later automatic retention.

Validate whether users understand Now versus Next, LiveCard versus combined Widget,
observed facts versus inference, and why new permissions or permanent work are
being proposed. Synthetic replay results do not establish production freshness.

## Open decisions and risks

- Define retention/compaction and task attribution without losing required evidence.
- Choose a minimal reusable transformation and declarative Widget contract before
  broadening executable capabilities.
- Specify which Feed repairs a maintenance grant allows and how versions roll back.
- Make sparse coverage, conflicting inputs, and forecasts understandable in Widgets.
- Determine when an otherwise healthy stream no longer contributes useful data.

The main risks are competing state owners, hidden collection or authority expansion,
unsafe Widget execution, schema breakage, and claims stronger than sampled evidence.
The boundaries and acceptance criteria above are intended to constrain them.
