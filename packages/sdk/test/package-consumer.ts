import type { InsightCatalogEntry, SourceRequestRule, Worker } from "@newsnext/sdk/models"
import type { ProviderConfig, SourceConfig } from "@newsnext/sdk/source"
import { createClient, NewsNextError } from "@newsnext/sdk"
import { actionContracts } from "@newsnext/sdk/actions"
import { createActionsClient } from "@newsnext/sdk/actions/client"
import { groupCount } from "@newsnext/sdk/analytics"
import { createClientWithTransport } from "@newsnext/sdk/runtime"
import { firstJsonSchemaIssue, sourceProviderSchema } from "@newsnext/sdk/schemas"
import { md5, parseHtml } from "@newsnext/sdk/source"
import { createClient as createWidgetClient } from "@newsnext/sdk/widget"

const params = { user: { type: "text", title: "User", default: "" } } as const
const source: SourceConfig<typeof params> = { params, loader: { type: "custom", load: async (params, context) => {
  const user: string = params.user.toLowerCase()
  const signal: AbortSignal = context.signal
  return { items: [{ title: user + signal.aborted, url: "https://example.com/item" }] }
} } }
const provider: ProviderConfig = { title: "Test", color: "slate", sources: { feed: source } }
const client = createClientWithTransport(async function* () {
  yield []
}, { timeoutMs: 1000 })
const cli = createClient({ command: ["bun", "newsnext"], cwd: "/tmp" })
const error = new NewsNextError("SOURCE_LOGIN_REQUIRED", "Sign in", { loginUrl: "https://example.com/login" })
const loginUrl: string | undefined = error.loginUrl
// @ts-expect-error Custom transports must not accept subprocess configuration.
createClientWithTransport(async function* () {}, { command: ["newsnext"] })
const exportedModels = null as unknown as [Worker, InsightCatalogEntry, SourceRequestRule]
void [provider, client, cli, loginUrl, exportedModels, createWidgetClient, actionContracts, createActionsClient, firstJsonSchemaIssue, sourceProviderSchema, parseHtml, md5, groupCount]
