import { readFile, writeFile } from "node:fs/promises"
import { resolve } from "node:path"
import process from "node:process"
import { appearanceSettingsSchema } from "@newsnext/application/settings/appearance"
import { blockRulesSchema, createDefaultPersistedSettings } from "@newsnext/application/settings/persisted-settings"
import { appEnvironment } from "@newsnext/internal-contracts/environment"
import { eventPayloadSchemas } from "@newsnext/internal-contracts/events"
import { browserOperationSchema, browserRegisterSchema, PROTOCOL_VERSION } from "@newsnext/internal-contracts/native-protocol"
import { cardSocketInputSchema, rpcInputSchemas, widgetCreatePresets } from "@newsnext/internal-contracts/rpc"
import { MAX_PENDING_WEB_CALLS, MAX_READ_ITEM_BATCH, MAX_WEB_INPUT_BYTES } from "@newsnext/internal-contracts/web-limits"
import { actionContracts, BoardIdInput, CardIdInput, EmptyObject, LiveWidgetIdInput, widgetLoaderActions, widgetViewActions } from "@newsnext/sdk/actions"
import { loaderMetadataSchema, networkRules, newsItemSchema, portableJsonSchemas, rssConfigDefinition } from "@newsnext/sdk/schemas"
import { consoleCompletionsGo, sdkMethods } from "../console-completions"
import metadata from "../../apps/daemon/package.json"

const daemon = resolve(import.meta.dirname, "../../apps/daemon")
const appearanceFields = Object.entries(appearanceSettingsSchema.properties)
const appearancePatchSchema = {
  type: "object",
  properties: appearanceSettingsSchema.properties,
  additionalProperties: false,
}

// Only the daemon bundle shares schema resources. Match TypeBox objects by
// identity so independent schemas with similar shapes keep their own scope.
const feed = actionContracts["source.get"].result.properties.feeds.items
const loaded = actionContracts["feed.load"].result.properties.content.properties
const shared = {
  ...actionContracts["feed.get"].result.$defs,
  empty: EmptyObject,
  placementFilter: actionContracts["liveCard.list"].params,
  boardIdInput: BoardIdInput,
  cardIdInput: CardIdInput,
  liveWidgetIdInput: LiveWidgetIdInput,
  browserConnectionInput: rpcInputSchemas["app.selectBrowser"],
  feed,
  feedMetadata: feed.properties.metadata,
  loadedFeed: loaded.feed,
  feedParams: feed.properties.params,
  networkRules,
  sourceIdentity: feed.properties.source,
  board: actionContracts["board.get"].result,
  liveWidget: actionContracts["liveWidget.get"].result,
  widgetData: actionContracts["widget.load"].result,
  widgetSnapshot: actionContracts["widget.readSnapshot"].result,
  liveCard: actionContracts["liveCard.get"].result,
  liveCardSummary: actionContracts["liveCard.readSummaries"].result.items,
  liveCardSnapshot: actionContracts["liveCard.readSnapshot"].result,
  newsItem: newsItemSchema,
  itemInfo: newsItemSchema.properties.info,
}
const references = new Map<unknown, string>(
  Object.entries(shared).map(([name, schema]) => [schema, `urn:newsnext:shared#/$defs/${name}`]),
)

const contracts = {
  version: metadata.version,
  protocolVersion: PROTOCOL_VERSION,
  environments: { development: appEnvironment(false), production: appEnvironment(true) },
  defaults: createDefaultPersistedSettings(),
  widgetLoaderActions: widgetLoaderActions.map(action => action.name),
  widgetViewActions: widgetViewActions.map(action => action.name),
  $defs: shared,
  sdk: sdkMethods,
  schemas: {
    "source": portableJsonSchemas.source,
    "feed": portableJsonSchemas.feed,
    "widget": portableJsonSchemas.widget,
    "workspace.board": shared.board,
    "feed.metadata": shared.feedMetadata,
    "feed.cached": loaded.feed,
    "feed.defaultedFields": loaded.defaultedFields,
    "card.feed": shared.liveCardSnapshot.properties.feed,
    "feed.loaderItem": newsItemSchema,
    "feed.loaderMetadata": loaderMetadataSchema,
    "rss": rssConfigDefinition,
    "plugin.network": networkRules,
    "settings.appearancePatch": appearancePatchSchema,
    "settings.blockRules": blockRulesSchema,
    "browserRegister": browserRegisterSchema,
    "browserOperation": browserOperationSchema,
    "cardSocket.input": cardSocketInputSchema,
    ...Object.fromEntries(Object.entries(rpcInputSchemas).map(([name, schema]) => [`rpc.${name}`, schema])),
  },
}
async function generated(path: string, contents: string): Promise<void> {
  const destination = resolve(daemon, path)
  if (await readFile(destination, "utf8").catch(() => "") === contents) return
  if (process.argv.includes("--check")) throw new Error(`Generated file ${path} is stale; run bun run generate`)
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

function contractJSON(data: object) {
  return `${JSON.stringify(data, function (_key, value: unknown) {
    const ref = this === shared ? undefined : references.get(value)
    return ref ? { $ref: ref } : value
  }, 2)}\n`
}
// The runtime needs method names only. Keep TypeBox and the schema graph out of clients.
function actionNames(name: string, names: string[]) {
  return `export const ${name} = [\n${names.map(id => `  "${id}",`).join("\n")}\n] as const\n`
}
await generated("../../packages/sdk/src/actions/methods.gen.ts", [
  "// Code generated from SDK Actions. DO NOT EDIT.\n",
  actionNames("builtinActions", Object.keys(actionContracts)),
  actionNames("widgetLoaderActions", contracts.widgetLoaderActions),
  actionNames("widgetViewActions", contracts.widgetViewActions),
].join(""))
await generated("internal/server/contracts.gen.json", contractJSON(contracts))
await generated("internal/server/testdata/events.gen.json", contractJSON(eventPayloadSchemas))
await generatedGo("protocol/appearance_settings.gen.go", appearanceGo)
await generatedGo("internal/server/web_limits.gen.go", limitsGo)
await generatedGo("../desktop/internal/app/console_sdk.gen.go", consoleCompletionsGo())
await generatedGo("protocol/widget_presets.gen.go", `// Code generated from widgetCreatePresets. DO NOT EDIT.
package protocol

func WidgetCreatePresets() []string {
  return []string{${widgetCreatePresets.map(name => JSON.stringify(name)).join(", ")}}
}
`)
