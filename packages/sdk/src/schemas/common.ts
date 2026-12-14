import * as Type from "typebox"

export const nonBlank = () => Type.String({ pattern: "\\S" })
export const identifier = () => Type.String({ pattern: "^[A-Za-z0-9_-]+$" })
export const strictObject = <T extends Parameters<typeof Type.Object>[0]>(properties: T) => (
  Type.Object(properties, { additionalProperties: false })
)

export const schemaRef = (name: string) => Type.Unsafe({ $ref: `#/$defs/${name}` })
