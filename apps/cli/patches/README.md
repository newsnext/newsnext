# Native Turso adapter transaction fix

`drizzle-orm@1.0.0-rc.4.patch` updates only the native Turso transaction entry point
in the ESM and CommonJS bundles. RC.4 calls Turso's deprecated `transaction()` and
ignores Drizzle's transaction behavior option. With the current driver this does
not hold exclusive connection ownership for an entire asynchronous transaction.

The patch uses `transactionAsync(nativeTransaction => ...)`, constructs the
Drizzle transaction session on that native handle and honors deferred/immediate/
exclusive behavior. Application code keeps the official
`drizzle-orm/tursodatabase/database` API, including typed `db.transaction()`.
Nested savepoints keep using the same transaction handle.

Bun applies the checked-in patch through `patchedDependencies` on install. Remove
it when the pinned upstream adapter implements this behavior, after rerunning
rollback, concurrent ownership and nested transaction tests. No generic SQLite
adapter, libSQL engine or application-level Database cast is used.
