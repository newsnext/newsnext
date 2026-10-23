import type { ActionContract } from "@newsnext/sdk/actions"
import type { Static, TSchema } from "typebox"
import Value from "typebox/value"

export interface ActionDefinition<
  Name extends string = string,
  Params extends TSchema = TSchema,
  Result extends TSchema = TSchema,
  Context = unknown,
> extends Readonly<Omit<ActionContract<Name, Params, Result>, "validate">> {
  execute: (value: unknown, context: Context) => Promise<Static<Result>>
}

export function defineAction<
  const Name extends string,
  const Params extends TSchema,
  const Result extends TSchema,
  Context,
>(
  configuration: ActionContract<Name, Params, Result>,
  handler: (params: Static<Params>, context: Context) => Static<Result> | Promise<Static<Result>>,
): ActionDefinition<Name, Params, Result, Context> {
  return {
    description: configuration.description,
    kind: configuration.kind,
    name: configuration.name,
    params: configuration.params,
    result: configuration.result,
    async execute(value, context): Promise<Static<Result>> {
      const parsed = parseActionValue(configuration.params, value, "parameters")
      configuration.validate?.(parsed)
      const result = await handler(parsed, context)
      return parseActionValue(configuration.result, result, "result")
    },
  }
}

function parseActionValue<Schema extends TSchema>(
  schema: Schema,
  value: unknown,
  label: string,
): Static<Schema> {
  try {
    return Value.Parse(schema, value)
  } catch (error) {
    const cause = error instanceof Error
      ? error.cause as { errors?: Array<{ instancePath?: string, message?: string }> } | undefined
      : undefined
    const issue = cause?.errors?.[0]
    const path = issue?.instancePath ? ` at '${issue.instancePath}'` : ""
    throw new Error(`Invalid Action ${label}${path}: ${issue?.message ?? "schema validation failed"}`, { cause: error })
  }
}
