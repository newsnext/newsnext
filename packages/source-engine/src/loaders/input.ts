import type { FeedExecRule, FeedParamSchemaMap } from "@newsnext/sdk/models"
import type { FeedLoaderContext, StructuredInput } from "@newsnext/sdk/source"
import type { LoaderTransport } from "../types"
import type { StaticFeedRequest } from "../templates/request"
import { compileFeedTemplateValue } from "../templates"
import { isTemplate } from "../templates/tree"
import { compileFeedRequest, staticFeedRequest } from "../templates/request"

interface CompiledInput {
  open: (params: Record<string, unknown>, execution: FeedLoaderContext) => Promise<{ requestUrl?: string, response: Response }>
  inspect?: () => StaticFeedRequest | undefined
}

export function compileLoaderInput(
  input: StructuredInput,
  location: string,
  params: FeedParamSchemaMap,
  baseUrl: string | undefined,
  rules: readonly FeedExecRule[] | undefined,
  transport: LoaderTransport,
): CompiledInput {
  if (input.exec !== undefined) {
    const [command, ...args] = input.exec
    // Only literal arguments are known here. The daemon checks every rendered argument.
    const allowed = rules?.some((rule) => {
      if (rule.command !== command) return false
      const expected = rule.args
      if (!expected) return true
      return expected.length === args.length && args.every((arg, i) => isTemplate(arg) || arg === expected[i])
    })
    if (!allowed) throw new Error(`${location}.exec requires a matching exec rule`)
    const argv = compileFeedTemplateValue(args, { location: `${location}.exec`, slot: "request", params })
    return {
      open: async (params, { signal }) => ({
        response: await transport.commandResponse(command, argv.render({ feed: { params } }), signal),
      }),
    }
  }

  if (input.request) {
    return { open: async (params, context) => ({ response: await input.request(params, context) }) }
  }

  const request = compileFeedRequest(input, location, params, baseUrl)
  return {
    inspect: () => staticFeedRequest(input, request),
    async open(params, { fetch }) {
      const scope = { feed: { params } }
      const url = request.renderRequestUrl(scope)
      return { requestUrl: url, response: await fetch(url, request.renderFetchOptions(scope)) }
    },
  }
}
