/** A semantic value shared by card titles and item annotations. */
export interface SourceTextPart<T = string> {
  /** Semantic identity, e.g. author.name or attributes.community. */
  field?: string
  /** Display value supplied by the producer; rendering never reads item data. */
  text: T
}

/** Plain text is intentionally opaque and never participates in semantic deduplication. */
export type SourceText = string | (string | SourceTextPart)[]

/** Annotation declarations may reference the current item before the Source engine resolves them. */
export type SourceAnnotation = string | (string | SourceTextPart | { field: string, text?: undefined })[]
