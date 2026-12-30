import * as Type from "typebox"
import { FEED_TYPES } from "../values/feed.js"
import { identifier, strictObject } from "./common"

const informationValue = Type.Union([Type.String(), Type.Number(), Type.Boolean()])
export const feedEntityDefinition = strictObject({
  id: Type.Optional(Type.String()),
  name: Type.String(),
  icon: Type.Optional(Type.String()),
  url: Type.Optional(Type.String()),
})
export const feedTitleDefinition = Type.Immutable(Type.Array(Type.Union([Type.String(), feedEntityDefinition])))

export function feedInfoEntry(entity: typeof feedEntityDefinition) {
  return Type.Union([
    informationValue,
    entity,
    Type.Array(entity),
    strictObject({ value: informationValue, text: Type.Optional(Type.String()), hidden: Type.Optional(Type.Boolean()) }),
  ])
}

export const feedMetadataDefinition = strictObject({
  title: Type.Optional(feedTitleDefinition),
  id: Type.Optional(Type.String()),
  icon: Type.Optional(Type.String()),
  url: Type.Optional(Type.String()),
  description: Type.Optional(Type.String()),
  info: Type.Optional(Type.Record(identifier(), feedInfoEntry(feedEntityDefinition))),
  type: Type.Optional(Type.Enum(FEED_TYPES)),
})

/** Definition shorthand is normalized before descriptors or collected results leave the engine. */
export const feedMetadataInputDefinition = strictObject({
  ...feedMetadataDefinition.properties,
  title: Type.Optional(Type.Union([Type.String(), feedTitleDefinition])),
})
