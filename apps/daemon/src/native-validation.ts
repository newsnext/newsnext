import type { Static, TSchema } from "typebox"
import { parseNativeValue } from "@newsnext/internal-contracts/native-protocol"
import { invalid } from "./errors.ts"

export function parseNative<T extends TSchema>(schema: T, value: unknown): Static<T> {
  try {
    return parseNativeValue(schema, value)
  } catch (error) {
    return invalid(error instanceof Error ? error.message : "Invalid native protocol value")
  }
}
