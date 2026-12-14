import { createHash } from "node:crypto"
import { readFile, writeFile } from "node:fs/promises"
import { resolve } from "node:path"
import process from "node:process"
import { appEnvironment } from "@newsnext/internal-contracts/environment"
import { nativeHelloSchema, PROTOCOL_VERSION } from "@newsnext/internal-contracts/native-protocol"
import cliPackage from "../../apps/cli/package.json"

const root = resolve(import.meta.dirname, "../../apps/cli/internal/contracts")
async function generated(name: string, contents: string): Promise<void> {
  if (name.endsWith(".go")) {
    const format = Bun.spawn(["gofmt"], { stdin: new TextEncoder().encode(contents), stdout: "pipe", stderr: "inherit" })
    contents = await new Response(format.stdout).text()
    if (await format.exited !== 0) throw new Error("Go contract formatting failed")
  }
  const path = resolve(root, name)
  if (await readFile(path, "utf8").catch(() => "") !== contents) {
    if (process.argv.includes("--check")) throw new Error(`CLI contract ${name} is stale; run bun run generate`)
    await writeFile(path, contents)
  }
}
const ipcCases = [["/tmp/news & next/db", "/tmp/news & next"], ["/tmp/新闻🌍/db", "/tmp/新闻🌍"], ["/tmp/line\u2028break/db", "/tmp/line\u2028break"]].map(paths => ({ paths, suffix: createHash("sha256").update(JSON.stringify(paths)).digest("hex").slice(0, 12) }))
await generated("metadata.gen.json", `${JSON.stringify({ version: cliPackage.version, protocolVersion: PROTOCOL_VERSION, environments: { development: appEnvironment(false), production: appEnvironment(true) }, ipcCases }, null, 2)}\n`)

// Generate the hello wire shape and its validation from the existing TypeBox schema.
// Refuse unsupported changes instead of silently weakening validation.
const definitions: string[] = []
function object(name: string, schema: Record<string, any>): string {
  if (schema.type !== "object" || schema.additionalProperties !== false) throw new Error(`Unsupported wire object: ${name}`)
  const fields: string[] = []
  const checks: string[] = []
  for (const [key, value] of Object.entries(schema.properties as Record<string, any>)) {
    const field = key[0]!.toUpperCase() + key.slice(1)
    let type: string
    if (value.type === "object") {
      type = `*${object(`${name}${field}`, value)}`
      checks.push(`if v.${field} == nil { return errors.New("Missing ${key}") }; if err := v.${field}.Validate(); err != nil { return err }`)
    } else if (value.type === "string") {
      type = "*string"
      checks.push(`if v.${field} == nil { return errors.New("Missing ${key}") }`)
      if (value.const !== undefined) checks.push(`if *v.${field} != ${JSON.stringify(value.const)} { return errors.New("Invalid ${key}") }`)
      if (value.minLength) checks.push(`if utf8.RuneCountInString(*v.${field}) < ${value.minLength} { return errors.New("Invalid ${key}") }`)
    } else if (value.type === "integer" && value.minimum === 0 && value.maximum === Number.MAX_SAFE_INTEGER) {
      type = "*uint64"
      checks.push(`if v.${field} == nil || *v.${field} > 9007199254740991 { return errors.New("Invalid ${key}") }`)
    } else {
      throw new Error(`Unsupported wire field ${name}.${key}`)
    }
    if (!(schema.required as string[]).includes(key)) throw new Error(`Optional wire field ${name}.${key} needs explicit support`)
    fields.push(`${field} ${type} \`json:"${key}"\``)
  }
  definitions.push(`type ${name} struct {\n${fields.join("\n")}\n}\nfunc (v ${name}) Validate() error {\n${checks.join("\n")}\nreturn nil\n}`)
  return name
}
object("Hello", nativeHelloSchema)
await generated("hello.gen.go", `// Code generated from nativeHelloSchema by scripts/cli/generate.ts. DO NOT EDIT.\npackage contracts\nimport ("errors"; "unicode/utf8")\n${definitions.join("\n\n")}\n`)
