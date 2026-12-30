import * as Type from "typebox"

export const nonBlank = () => Type.String({ pattern: "\\S" })
export const identifier = () => Type.String({ pattern: "^[A-Za-z0-9_-]+$" })
export const strictObject = <T extends Parameters<typeof Type.Object>[0]>(properties: T) => (
  Type.Object(properties, { additionalProperties: false })
)

export const schemaRef = <Name extends string>(name: Name) => Type.Ref(`#/$defs/${name}` as const)

// Resolve the same local JSON pointers in TypeBox's static context as on the wire.
export type SchemaValue<Schema extends Type.TSchema> = Schema extends { $defs: infer Defs extends Type.TProperties }
  ? Type.Static<Schema, { [Key in keyof Defs & string as `#/$defs/${Key}`]: Defs[Key] }>
  : Type.Static<Schema>
