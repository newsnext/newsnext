import * as Type from "typebox"
import { COLORS } from "@newsnext/shared/theme"
import { CATEGORY_IDS } from "../values/feed.js"
import { nonBlank, strictObject } from "./common"

// Fragments are opaque to Source validation; validate the expanded Feed separately.
const snippet = Type.Object({}, {
  additionalProperties: true,
  not: { anyOf: ["id", "use", "omit"].map(key => ({ required: [key] })) },
})
export const sourceIdentityDefinition = strictObject({
  title: nonBlank(),
  color: Type.Enum(COLORS),
  category: Type.Optional(Type.Enum(CATEGORY_IDS)),
  icon: Type.Optional(Type.String()),
  baseUrl: Type.Optional(Type.String()),
})

export const sourceManifestDefinition = strictObject({
  ...sourceIdentityDefinition.properties,
  snippets: Type.Optional(Type.Record(nonBlank(), snippet)),
  feeds: Type.Array(Type.Object({
    id: Type.String({ pattern: "^[^:\\s]+$", not: { enum: ["__proto__", "constructor", "prototype"] } }),
    use: Type.Optional(Type.Array(nonBlank())),
    omit: Type.Optional(Type.Array(Type.String({ pattern: "^[^.\\s\\[\\]]+(?:\\.[^.\\s\\[\\]]+)*$" }))),
  }, { additionalProperties: true }), { minItems: 1 }),
})
