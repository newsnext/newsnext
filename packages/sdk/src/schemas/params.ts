import * as Type from "typebox"
import { identifier, nonBlank, strictObject } from "./common"

const paramBase = {
  title: nonBlank(),
  description: Type.Optional(Type.String()),
  icon: Type.Optional(Type.String()),
  required: Type.Optional(Type.Boolean()),
  validate: Type.Optional(Type.Union([
    strictObject({ format: Type.Literal("digits") }),
    strictObject({ regex: Type.String() }),
  ])),
}
const selectOption = strictObject({ label: Type.String(), value: Type.String() })
const selectValues = () => Type.Array(selectOption, { minItems: 1 })

const feedParam = Type.Union([
  strictObject({ ...paramBase, type: Type.Literal("text"), default: Type.String() }),
  strictObject({ ...paramBase, type: Type.Literal("url"), default: Type.String() }),
  strictObject({
    ...paramBase,
    type: Type.Literal("number"),
    default: Type.Number(),
    min: Type.Optional(Type.Number()),
    max: Type.Optional(Type.Number()),
  }),
  strictObject({ ...paramBase, type: Type.Literal("switch"), default: Type.Boolean() }),
  strictObject({
    ...paramBase,
    type: Type.Literal("select"),
    default: Type.String(),
    values: selectValues(),
  }),
  strictObject({
    ...paramBase,
    type: Type.Literal("multiselect"),
    default: Type.Array(Type.String()),
    values: selectValues(),
  }),
])
export const paramsDefinition = Type.Record(identifier(), feedParam, { additionalProperties: false })
export const widgetParamsDefinition = Type.Record(identifier(), Type.Union([feedParam, strictObject({
  title: nonBlank(),
  type: Type.Literal("liveCards"),
  default: Type.Union([strictObject({ type: Type.Literal("board") }), strictObject({ type: Type.Literal("cards"), cardIds: Type.Array(identifier(), { uniqueItems: true }) })]),
})]), { additionalProperties: false })
