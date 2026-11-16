import { mkdir, readFile, writeFile } from "node:fs/promises"
import { resolve } from "node:path"
import process from "node:process"
import { createDefaultPersistedSettings } from "@newsnext/application/settings/persisted-settings"
import { appEnvironment } from "@newsnext/internal-contracts/environment"
import { eventPayloadSchemas } from "@newsnext/internal-contracts/events"
import { browserOperationSchema, browserRegisterSchema, PROTOCOL_VERSION } from "@newsnext/internal-contracts/native-protocol"
import { rpcInputSchemas } from "@newsnext/internal-contracts/rpc"
import { actionContracts } from "@newsnext/sdk/actions"
import { portableJsonSchemas } from "@newsnext/sdk/schemas"
import { COLORS } from "@newsnext/shared/theme"
import metadata from "../../apps/daemon/package.json"

const directory = resolve(import.meta.dirname, "../../apps/daemon/internal/server")
await mkdir(directory, { recursive: true })
const contracts = {
  version: metadata.version,
  protocolVersion: PROTOCOL_VERSION,
  environments: { development: appEnvironment(false), production: appEnvironment(true) },
  defaults: createDefaultPersistedSettings(),
  colors: COLORS,
  actions: Object.values(actionContracts).map(({ name, kind, description, params, result }) => ({ name, kind, description, inputSchema: params, outputSchema: result })),
  schemas: {
    ...portableJsonSchemas,
    browserRegister: browserRegisterSchema,
    browserOperation: browserOperationSchema,
    ...Object.fromEntries(Object.entries(rpcInputSchemas).map(([name, schema]) => [`rpc.${name}`, schema])),
    ...Object.fromEntries(Object.entries(eventPayloadSchemas).map(([name, schema]) => [`event.${name}`, schema])),
  },
}
const path = resolve(directory, "contracts.gen.json")
const contents = `${JSON.stringify(contracts, null, 2)}\n`
if (process.argv.includes("--check")) {
  if (await readFile(path, "utf8").catch(() => "") !== contents) throw new Error("Go contracts are stale; run bun run --cwd apps/daemon generate")
} else if (await readFile(path, "utf8").catch(() => "") !== contents) {
  await writeFile(path, contents)
}
