import { resolve } from "node:path"

// Unsigned, mode-independent artifacts. Each directory has one Turbo producer;
// App assembly copies them into its own development/verification/production tree.
export const artifactDirectory = resolve(import.meta.dirname, "../../.generated/artifacts")
