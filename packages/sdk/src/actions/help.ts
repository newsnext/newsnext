// Used at build time for built-ins and once during Plugin discovery.
// Keep the schema compiler out of the script VM.
export interface Schema {
  type?: string
  properties?: Record<string, unknown>
  required?: readonly string[]
  anyOf?: readonly Schema[]
  items?: Schema
  enum?: readonly unknown[]
  const?: unknown
}

function fieldName(name: string, schema: Schema): string {
  const key = /^[a-zA-Z_$][\w$]*$/.test(name) ? name : JSON.stringify(name)
  return schema.required?.includes(name) ? key : `${key}?`
}

function choices(field: Schema): string | undefined {
  if (field.const !== undefined) return JSON.stringify(field.const)
  const options = field.enum ?? (field.anyOf?.every(item => item.const !== undefined) ? field.anyOf.map(item => item.const) : undefined)
  if (options?.length && options.length <= 3) return options.map(value => JSON.stringify(value)).join(" | ")
}

export function argumentsHint(schema: Schema, omit: string[] = []): string {
  if (schema.anyOf) return schema.anyOf.map(item => argumentsHint(item, omit)).join(" | ")
  const properties = schema.properties ?? {}
  const required = schema.required ?? []
  const keys = [...required, ...Object.keys(properties).filter(key => !required.includes(key))]
  const fields = keys.filter(name => !omit.includes(name)).map((name) => {
    const key = fieldName(name, schema)
    const field = (properties[name] ?? {}) as Schema
    const hint = choices(field)
    return hint ? `${key}: ${hint}` : key
  })
  return fields.length ? `{ ${fields.join(", ")} }` : ""
}

// Expand the envelopes users navigate to get to the actual data. Keep
// metadata, raw loader data and other arbitrary payloads opaque.
export function resultHint(schema: Schema): string {
  if (schema.anyOf) return schema.anyOf.map(resultHint).join(" | ")
  if (schema.items) return `${resultHint(schema.items)}[]`
  if (!schema.properties) return choices(schema) ?? (typeof schema.type === "string" ? schema.type : "JSON")
  const fields = Object.entries(schema.properties).map(([name, value]) => {
    const field = value as Schema
    const key = fieldName(name, schema)
    const hint = ["content", "items", "execution", "nowLayer", "nextLayer"].includes(name)
      ? resultHint(field)
      : choices(field)
    return hint ? `${key}: ${hint}` : key
  })
  return fields.length ? `{ ${fields.join(", ")} }` : "{}"
}

export function exampleInput(schema: Schema): string {
  const input = schema.anyOf?.[0] ?? schema
  const required = input.required ?? []
  if (!required.length) return ""
  return JSON.stringify(Object.fromEntries(required.map((key) => {
    const field = input.properties?.[key] as Schema | undefined
    const sample = field?.const !== undefined ? field.const : field?.enum?.[0]
    if (sample !== undefined) return [key, sample]
    switch (field?.type) {
      case "boolean": return [key, true]
      case "number":
      case "integer": return [key, 1]
      case "array": return [key, []]
      case "object": return [key, {}]
      default: return [key, `<${key}>`]
    }
  })))
}
