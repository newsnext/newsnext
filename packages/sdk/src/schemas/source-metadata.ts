import Type from "typebox"
import { FEED_PRESENTATION_TYPES } from "../models/feed.js"
import { identifier, strictObject } from "./common"

const informationValue = Type.Union([Type.String(), Type.Number(), Type.Boolean()])
const feedEntityDefinition = strictObject({
  id: Type.Optional(Type.String()),
  name: Type.String(),
  icon: Type.Optional(Type.String()),
  url: Type.Optional(Type.String()),
})
export const feedMetadataDefinition = strictObject({
  id: Type.Optional(Type.String()),
  name: Type.Optional(Type.String()),
  icon: Type.Optional(Type.String()),
  url: Type.Optional(Type.String()),
  description: Type.Optional(Type.String()),
  label: Type.Optional(Type.String()),
  info: Type.Optional(Type.Record(identifier(), Type.Union([
    informationValue,
    feedEntityDefinition,
    Type.Array(feedEntityDefinition),
    strictObject({ value: informationValue, text: Type.Optional(Type.String()), hidden: Type.Optional(Type.Boolean()) }),
  ]))),
  type: Type.Optional(Type.Union(FEED_PRESENTATION_TYPES.map(type => Type.Literal(type)))),
})
