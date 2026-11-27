import { readFile, writeFile } from "node:fs/promises"
import { resolve } from "node:path"
import process from "node:process"
import { appearanceSettingsSchema } from "@newsnext/application/settings/appearance"
import { createDefaultPersistedSettings } from "@newsnext/application/settings/persisted-settings"
import { appEnvironment } from "@newsnext/internal-contracts/environment"
import { eventPayloadSchemas } from "@newsnext/internal-contracts/events"
import { browserOperationSchema, browserRegisterSchema, PROTOCOL_VERSION } from "@newsnext/internal-contracts/native-protocol"
import { rpcInputSchemas } from "@newsnext/internal-contracts/rpc"
import { actionContracts } from "@newsnext/sdk/actions"
import { portableJsonSchemas } from "@newsnext/sdk/schemas"
import metadata from "../../apps/daemon/package.json"

const daemon = resolve(import.meta.dirname, "../../apps/daemon")
const appearanceFields = Object.entries(appearanceSettingsSchema.properties)
const appearanceDefaultsOnMissing = appearanceFields.filter(([, field]) => "defaultWhenMissing" in field && field.defaultWhenMissing === true).map(([key]) => key)
const appearancePatchSchema = {
  type: "object",
  properties: appearanceSettingsSchema.properties,
  additionalProperties: false,
}
const contracts = {
  version: metadata.version,
  protocolVersion: PROTOCOL_VERSION,
  environments: { development: appEnvironment(false), production: appEnvironment(true) },
  defaults: createDefaultPersistedSettings(),
  appearanceDefaultsOnMissing,
  actions: Object.values(actionContracts).map(({ name, kind, description, params, result }) => ({ name, kind, description, inputSchema: params, outputSchema: result })),
  schemas: {
    ...portableJsonSchemas,
    "settings.appearancePatch": appearancePatchSchema,
    "browserRegister": browserRegisterSchema,
    "browserOperation": browserOperationSchema,
    ...Object.fromEntries(Object.entries(rpcInputSchemas).map(([name, schema]) => [`rpc.${name}`, schema])),
    ...Object.fromEntries(Object.entries(eventPayloadSchemas).map(([name, schema]) => [`event.${name}`, schema])),
  },
}
async function generated(path: string, contents: string): Promise<void> {
  const destination = resolve(daemon, path)
  if (await readFile(destination, "utf8").catch(() => "") === contents) return
  if (process.argv.includes("--check")) throw new Error(`Go contract ${path} is stale; run bun run generate`)
  await writeFile(destination, contents)
}

const appearanceGoFields = appearanceFields.map(([key, field]) => {
  let type: string
  if ("enum" in field && field.enum.every(value => typeof value === "string")) type = "string"
  else if ("type" in field && field.type === "string") type = "string"
  else if ("type" in field && field.type === "integer") type = "int"
  else if ("type" in field && field.type === "boolean") type = "bool"
  else throw new Error(`Unsupported appearance setting type: ${key}`)
  return `${key[0]!.toUpperCase()}${key.slice(1)} ${type} \`json:"${key}"\``
})
const appearanceGo = `// Code generated from appearanceSettingsSchema. DO NOT EDIT.
package protocol

type AppearanceSettings struct {
${appearanceGoFields.join("\n")}
}
`
const format = Bun.spawn(["gofmt"], { stdin: new TextEncoder().encode(appearanceGo), stdout: "pipe", stderr: "inherit" })
const formattedAppearanceGo = await new Response(format.stdout).text()
if (await format.exited !== 0) throw new Error("Go contract formatting failed")

await generated("internal/server/contracts.gen.json", `${JSON.stringify(contracts, null, 2)}\n`)
await generated("protocol/appearance_settings.gen.go", formattedAppearanceGo)
