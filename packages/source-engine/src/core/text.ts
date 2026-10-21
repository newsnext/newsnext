import type { NewsItem, SourceAnnotation, SourceText, SourceTextPart } from "@newsnext/sdk/models"
import type { CompiledSourceTemplate } from "./template"
import { isSourceAnnotation, isSourceText, sourceTextParts } from "@newsnext/sdk/models"
import { isSourceTextField } from "@newsnext/shared/utils"
import { compileSourceTemplate, createSourceTemplateScope } from "./template"

export interface CompiledTextPart {
  field?: string
  template?: CompiledSourceTemplate
}

export type CompiledText = CompiledSourceTemplate | CompiledTextPart[]

export function compileText(value: SourceAnnotation, location: string): CompiledText {
  if (typeof value === "string") return compileSourceTemplate(value, { location, slot: "annotation" })
  if (!isSourceAnnotation(value)) throw new TypeError(`${location} must contain text or field references`)
  return value.map((part, index) => {
    const { field, text } = typeof part === "string" ? { text: part } : part
    return {
      field,
      template: text === undefined ? undefined : compileSourceTemplate(text, { location: `${location}.${index}.text`, slot: "annotation" }),
    }
  })
}

export function renderText(value: CompiledText, item: unknown): SourceText {
  const scope = createSourceTemplateScope(undefined, { item })
  if (!Array.isArray(value)) return value.render(scope).trim()
  return resolveAnnotation(value.map(({ field, template }) => ({ field, text: template?.render(scope) })), item)
}

/** Resolve only item-scoped declarations; card titles must already contain their display values. */
export function resolveAnnotation(value: unknown, item: unknown): SourceText {
  if (!isSourceAnnotation(value)) throw new TypeError("Invalid Source annotation")
  if (typeof value === "string") return value.trim()
  return value.flatMap((part): (string | SourceTextPart)[] => {
    const field = typeof part === "string" ? undefined : part.field
    const raw = typeof part === "string" ? part : part.text ?? readItemField(item, field)
    if (typeof raw !== "string" && typeof raw !== "number" && typeof raw !== "boolean") return []
    const text = String(raw).trim()
    return text ? [{ ...(field ? { field } : {}), text }] : []
  })
}

export function defaultAnnotation(item: NewsItem): SourceText {
  return resolveAnnotation([
    ...(item.author ? [{ field: "author.name" }] : []),
    ...Object.keys(item.attributes ?? {}).map(key => `attributes.${key}`).filter(isSourceTextField).map(field => ({ field })),
  ].slice(0, 32), item)
}

function readItemField(item: unknown, field: string | undefined): unknown {
  if (!field) return undefined
  return field.split(".").reduce<unknown>((value, key) => (
    value !== null && typeof value === "object" && Object.hasOwn(value, key)
      ? (value as Record<string, unknown>)[key]
      : undefined
  ), item)
}

export function normalizeSourceText(value: unknown): SourceText {
  if (!isSourceText(value)) throw new TypeError("Invalid Source text")
  if (typeof value === "string") return value.trim()
  return sourceTextParts(value)
}
