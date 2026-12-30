import type { TSchema } from "typebox"
import * as Type from "typebox"
import { NEWS_ITEM_STAT_KEYS } from "../values/feed.js"
import { identifier, nonBlank, schemaRef, strictObject } from "./common"

const fieldTransformDefinition = Type.Union([
  Type.Enum(["strip_html", "normalize_whitespace", "first_line", "date_to_ms", "seconds_to_ms", "parse_compact_number", "css_url", "favicon_url", "absolute_url", "lowercase"] as const),
  strictObject({ op: Type.Literal("date_to_ms"), format: Type.Optional(Type.String()), timezone: Type.Optional(Type.String()) }),
  strictObject({ op: Type.Literal("timestamp_precision"), milliseconds: Type.Integer({ minimum: 1 }) }),
  strictObject({ op: Type.Literal("normalize_lines"), spacing: Type.Optional(Type.Integer({ minimum: 1, maximum: 4 })) }),
  strictObject({ op: Type.Literal("truncate"), length: Type.Integer({ minimum: 0 }), suffix: Type.Optional(Type.String()) }),
  strictObject({ op: Type.Literal("replace"), search: Type.String({ minLength: 1 }), replacement: Type.String() }),
  strictObject({ op: Type.Literal("append"), value: Type.String() }),
  strictObject({ op: Type.Literal("number_format"), style: Type.Optional(Type.Union([Type.Literal("decimal"), Type.Literal("percent")])), maximumFractionDigits: Type.Optional(Type.Integer({ minimum: 0, maximum: 20 })) }),
  strictObject({ op: Type.Literal("regex_extract"), pattern: Type.String({ minLength: 1, maxLength: 500 }), group: Type.Optional(Type.Integer({ minimum: 0, maximum: 99 })) }),
  strictObject({ op: Type.Literal("regex_replace"), pattern: Type.String({ minLength: 1, maxLength: 500 }), replacement: Type.Optional(Type.String()) }),
  strictObject({ op: Type.Literal("relative_date_to_ms"), timezone: Type.Optional(Type.String()) }),
])
const fieldTransformsDefinition = Type.Union([
  fieldTransformDefinition,
  Type.Array(fieldTransformDefinition, { minItems: 1, maxItems: 16 }),
])
const relative = <T extends string>(type: T) => strictObject({ type: Type.Literal(type), selector: Type.Optional(Type.String()) })
const htmlTraversal = Type.Union([
  strictObject({ type: Type.Literal("closest"), selector: nonBlank() }),
  relative("next"),
  relative("previous"),
  relative("siblings"),
  strictObject({ type: Type.Literal("parent") }),
])
const jsonField = Type.Union([
  Type.String(),
  strictObject({
    select: Type.Optional(Type.String()),
    template: Type.Optional(Type.String()),
    transform: Type.Optional(schemaRef("fieldTransforms")),
  }),
])
const htmlField = Type.Union([
  Type.String(),
  strictObject({
    ...jsonField.anyOf[1].properties,
    select: Type.Optional(Type.Union([Type.String(), Type.Array(Type.String())])),
    attr: Type.Optional(Type.String()),
    scope: Type.Optional(Type.Union([Type.Literal("document"), Type.Literal("item")])),
    all: Type.Optional(Type.Boolean()),
    separator: Type.Optional(Type.String()),
    brSeparator: Type.Optional(Type.String()),
    content: Type.Optional(Type.Union([Type.Literal("text"), Type.Literal("html"), Type.Literal("outerHtml")])),
    traverse: Type.Optional(Type.Union([htmlTraversal, Type.Array(htmlTraversal, { minItems: 1 })])),
  }),
])
function extractionDefinitions<Field extends TSchema>(field: Field) {
  const entity = strictObject({ id: Type.Optional(field), name: field, icon: Type.Optional(field), url: Type.Optional(field) })
  const infoField = Type.Union([
    entity,
    strictObject({ value: field, text: Type.Optional(field), hidden: Type.Optional(Type.Boolean()) }),
    field,
  ])
  const info = Type.Record(identifier(), Type.Union([infoField, strictObject({ items: Type.String(), fields: entity })]))
  const fields = strictObject({
    id: Type.Optional(field),
    title: Type.Union([field, Type.Array(Type.Union([field, entity]), { minItems: 1 })]),
    url: field,
    publishedAt: Type.Optional(field),
    info: Type.Optional(info),
    stats: Type.Optional(strictObject(Object.fromEntries(NEWS_ITEM_STAT_KEYS.map(key => [key, Type.Optional(field)])))),
    mark: Type.Optional(strictObject({ src: field, label: Type.Optional(field) })),
    content: Type.Optional(strictObject(Object.fromEntries(["text", "html", "markdown", "pictures", "thumbnail"].map(key => [key, Type.Optional(field)])))),
  })
  const metadata = strictObject({
    title: Type.Optional(fields.properties.title),
    id: Type.Optional(field),
    icon: Type.Optional(field),
    url: Type.Optional(field),
    description: Type.Optional(field),
    type: Type.Optional(field),
    info: Type.Optional(info),
  })
  return { fields, metadata, infoField }
}
const jsonExtraction = extractionDefinitions(schemaRef("jsonField"))
export const htmlExtraction = extractionDefinitions(schemaRef("htmlField"))

export const extractionDefs = {
  fieldTransforms: fieldTransformsDefinition,
  jsonField,
  htmlField,
  jsonFields: jsonExtraction.fields,
  htmlFields: htmlExtraction.fields,
  jsonMetadataFields: jsonExtraction.metadata,
  htmlMetadataFields: htmlExtraction.metadata,
}
