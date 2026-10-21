import type { SourceAnnotation, SourceText, SourceTextPart } from "../typings/text"

export const SOURCE_TEXT_FIELD_PATTERN = "^(?:author\\.name|attributes\\.[\\w-]+)$"
const sourceTextFieldPattern = new RegExp(SOURCE_TEXT_FIELD_PATTERN)

export function isSourceTextField(value: unknown): value is string {
  return typeof value === "string" && sourceTextFieldPattern.test(value)
}

export function sourceTextParts(value: SourceText | undefined): SourceTextPart[] {
  const parts = typeof value === "string" ? [value] : value ?? []
  return parts.flatMap((part) => {
    const field = typeof part === "string" ? undefined : part.field
    const text = (typeof part === "string" ? part : part.text).trim()
    return text ? [{ ...(field ? { field } : {}), text }] : []
  })
}

export function sourceText(value: SourceText | undefined): string {
  return sourceTextParts(value).map(part => part.text).join(" · ")
}

export function isSourceText(value: unknown): value is SourceText {
  return isSourceAnnotation(value) && (typeof value === "string" || value.every(part => typeof part === "string" || typeof part.text === "string"))
}

export function isSourceAnnotation(value: unknown): value is SourceAnnotation {
  return typeof value === "string" || (Array.isArray(value) && value.length <= 32 && value.every(part => (
    typeof part === "string" || (part !== null && typeof part === "object" && !Array.isArray(part)
      && Object.keys(part).every(key => key === "text" || key === "field")
      && (part.text !== undefined || part.field !== undefined)
      && (part.text === undefined || typeof part.text === "string")
      && (part.field === undefined || isSourceTextField(part.field))
    )
  )))
}

/** Only explicitly identified semantic parts can be omitted; free text is never compared. */
export function omitSourceText(value: SourceText, represented: readonly SourceTextPart[]): SourceText {
  if (typeof value === "string") return value
  return value.filter(part => typeof part === "string" || !isSourceTextRepresented(part, represented))
}

export function isSourceTextRepresented(part: SourceTextPart, represented: readonly SourceTextPart[]): boolean {
  return Boolean(part.field && represented.some(other => (
    other.field === part.field && other.text.trim() === part.text.trim()
  )))
}
