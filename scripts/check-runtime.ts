import { engines, packageManager } from "../package.json"

// Bun's registry version identifies the installable canary. Bun.version reports its base version.
const canaryRevision = "b15f51302d72e1cd9038ecd0cf33782c02ee7681"

if (Bun.version !== engines.bun || Bun.revision !== canaryRevision) {
  throw new Error(`Use ${packageManager} (${engines.bun}+${canaryRevision.slice(0, 9)}). Found ${Bun.version}+${Bun.revision.slice(0, 9)}`)
}
