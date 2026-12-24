import { readFile, writeFile } from "node:fs/promises"
import { resolve } from "node:path"
import process from "node:process"
import { appearanceSettingsSchema } from "@newsnext/application/settings/appearance"
import { createDefaultPersistedSettings } from "@newsnext/application/settings/persisted-settings"
import { appEnvironment } from "@newsnext/internal-contracts/environment"
import { eventPayloadSchemas } from "@newsnext/internal-contracts/events"
import { browserOperationSchema, browserRegisterSchema, PROTOCOL_VERSION } from "@newsnext/internal-contracts/native-protocol"
import { cardSocketInputSchema, rpcInputSchemas, widgetCreatePresets } from "@newsnext/internal-contracts/rpc"
import { MAX_PENDING_WEB_CALLS, MAX_READ_ITEM_BATCH, MAX_WEB_INPUT_BYTES } from "@newsnext/internal-contracts/web-limits"
import { actionContracts, widgetQueryActions } from "@newsnext/sdk/actions"
import { networkRules, portableJsonSchemas, rssConfigDefinition } from "@newsnext/sdk/schemas"
import { consoleCompletionsGo } from "../console-completions"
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
  widgetQueries: widgetQueryActions.map(action => action.name),
  actions: Object.values(actionContracts).map(({ name, kind, description, params, result }) => ({ name, kind, description, inputSchema: params, outputSchema: result })),
  schemas: {
    ...portableJsonSchemas,
    "rss": rssConfigDefinition,
    "plugin.network": networkRules,
    "settings.appearancePatch": appearancePatchSchema,
    "browserRegister": browserRegisterSchema,
    "browserOperation": browserOperationSchema,
    "cardSocket.input": cardSocketInputSchema,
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
const limitsGo = `// Code generated from @newsnext/internal-contracts/web-limits. DO NOT EDIT.
package server

const (
  webInputLimit = ${MAX_WEB_INPUT_BYTES}
  maxPendingWebCalls = ${MAX_PENDING_WEB_CALLS}
  maxReadItemBatch = ${MAX_READ_ITEM_BATCH}
)
`
async function generatedGo(path: string, source: string): Promise<void> {
  const format = Bun.spawn(["gofmt"], { stdin: new TextEncoder().encode(source), stdout: "pipe", stderr: "inherit" })
  const output = await new Response(format.stdout).text()
  if (await format.exited !== 0) throw new Error("Go contract formatting failed")
  await generated(path, output)
}

await generated("internal/server/contracts.gen.json", `${JSON.stringify(contracts, null, 2)}\n`)
await generatedGo("protocol/appearance_settings.gen.go", appearanceGo)
await generatedGo("internal/server/web_limits.gen.go", limitsGo)
await generatedGo("../desktop/internal/app/console_sdk.gen.go", consoleCompletionsGo())
await generatedGo("protocol/widget_presets.gen.go", `// Code generated from widgetCreatePresets. DO NOT EDIT.
package protocol

func WidgetCreatePresets() []string {
  return []string{${widgetCreatePresets.map(name => JSON.stringify(name)).join(", ")}}
}
`)
