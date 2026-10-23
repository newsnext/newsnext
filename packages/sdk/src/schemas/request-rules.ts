import Type from "typebox"
import { strictObject } from "./common"

const literals = (values: string[]) => Type.Union(values.map(value => Type.Literal(value)))
const strings = () => Type.Array(Type.String())
const header = Type.String({ minLength: 1 })
const headerValue = Type.String({ maxLength: 2048, pattern: "^[^\\r\\n]*$" })
const modifyHeader = Type.Union([
  strictObject({ header, operation: Type.Literal("remove") }),
  strictObject({ header, operation: literals(["append", "set"]), value: headerValue }),
])
const headerCondition = strictObject({ header, values: Type.Optional(strings()), excludedValues: Type.Optional(strings()) })
const redirect = strictObject({
  extensionPath: Type.Optional(Type.String()),
  regexSubstitution: Type.Optional(Type.String()),
  url: Type.Optional(Type.String()),
  transform: Type.Optional(strictObject({
    ...Object.fromEntries(["fragment", "host", "password", "path", "port", "query", "scheme", "username"].map(key => [key, Type.Optional(Type.String())])),
    queryTransform: Type.Optional(strictObject({
      removeParams: Type.Optional(strings()),
      addOrReplaceParams: Type.Optional(Type.Array(strictObject({ key: Type.String(), value: Type.String(), replaceOnly: Type.Optional(Type.Boolean()) }))),
    })),
  })),
})
const action = Type.Union([
  strictObject({ type: literals(["allow", "allowAllRequests", "block", "upgradeScheme"]) }),
  strictObject({ type: Type.Literal("redirect"), redirect }),
  strictObject({
    type: Type.Literal("modifyHeaders"),
    requestHeaders: Type.Optional(Type.Array(modifyHeader, { minItems: 1, maxItems: 5 })),
    responseHeaders: Type.Optional(Type.Array(modifyHeader, { minItems: 1, maxItems: 5 })),
  }),
])
const resourceType = literals(["main_frame", "sub_frame", "stylesheet", "script", "image", "font", "object", "xmlhttprequest", "ping", "csp_report", "media", "websocket", "webtransport", "webbundle", "other"])
const requestMethod = literals(["connect", "delete", "get", "head", "options", "patch", "post", "put", "other"])

/** Browser DNR rule structure; host authorization and aggregate limits are checked by the engine. */
export const feedRequestRuleDefinition = strictObject({
  priority: Type.Optional(Type.Integer({ minimum: 1 })),
  action,
  condition: strictObject({
    requestDomains: Type.Array(Type.String({ pattern: "^(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?\\.)*[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?$" }), { minItems: 1, maxItems: 20 }),
    ...Object.fromEntries(["domains", "excludedDomains", "initiatorDomains", "excludedInitiatorDomains", "excludedRequestDomains", "topDomains", "excludedTopDomains"].map(key => [key, Type.Optional(strings())])),
    domainType: Type.Optional(literals(["firstParty", "thirdParty"])),
    urlFilter: Type.Optional(Type.String({ minLength: 1 })),
    regexFilter: Type.Optional(Type.String({ minLength: 1 })),
    isUrlFilterCaseSensitive: Type.Optional(Type.Boolean()),
    requestMethods: Type.Optional(Type.Array(requestMethod, { minItems: 1 })),
    excludedRequestMethods: Type.Optional(Type.Array(requestMethod)),
    resourceTypes: Type.Optional(Type.Array(resourceType, { minItems: 1 })),
    excludedResourceTypes: Type.Optional(Type.Array(resourceType)),
    tabIds: Type.Optional(Type.Array(Type.Integer(), { minItems: 1 })),
    excludedTabIds: Type.Optional(Type.Array(Type.Integer())),
    responseHeaders: Type.Optional(Type.Array(headerCondition)),
    excludedResponseHeaders: Type.Optional(Type.Array(headerCondition)),
  }),
})
