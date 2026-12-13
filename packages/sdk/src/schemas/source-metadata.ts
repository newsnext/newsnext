import * as Type from "typebox"
import { FEED_PRESENTATION_TYPES } from "../values/feed.js"
import { identifier, strictObject } from "./common"

const informationValue = Type.Union([Type.String(), Type.Number(), Type.Boolean()])
export const feedEntityDefinition = strictObject({
  id: Type.Optional(Type.String()),
  name: Type.String(),
  icon: Type.Optional(Type.String()),
  url: Type.Optional(Type.String()),
})
export const feedTitleDefinition = Type.Array(Type.Union([Type.String(), feedEntityDefinition]))

export const feedMetadataDefinition = strictObject({
  title: Type.Optional(feedTitleDefinition),
  id: Type.Optional(Type.String()),
  icon: Type.Optional(Type.String()),
  url: Type.Optional(Type.String()),
  description: Type.Optional(Type.String()),
  info: Type.Optional(Type.Record(identifier(), Type.Union([
    informationValue,
    feedEntityDefinition,
    Type.Array(feedEntityDefinition),
    strictObject({ value: informationValue, text: Type.Optional(Type.String()), hidden: Type.Optional(Type.Boolean()) }),
  ]))),
  type: Type.Optional(Type.Union(FEED_PRESENTATION_TYPES.map(type => Type.Literal(type)))),
})

/** Definition shorthand is normalized before descriptors or collected results leave the engine. */
export const feedMetadataInputDefinition = strictObject({
  ...feedMetadataDefinition.properties,
  title: Type.Optional(Type.Union([Type.String(), feedTitleDefinition])),
})
