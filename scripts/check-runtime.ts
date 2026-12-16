import { engines, packageManager } from "../package.json"

// bun --revision identifies the canary. Bun.version reports its base version.
const canaryRevision = "398997924208d0e4c943661dcd4361c2a7aff626"

if (Bun.version !== engines.bun || Bun.revision !== canaryRevision) {
  throw new Error(`Use ${packageManager}. Found ${Bun.version}+${Bun.revision.slice(0, 9)}`)
}
