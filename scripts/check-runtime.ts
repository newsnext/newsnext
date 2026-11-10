import { engines } from "../package.json"

if (Bun.version !== engines.bun) {
  throw new Error(`Use Bun ${engines.bun}; found ${Bun.version}`)
}
