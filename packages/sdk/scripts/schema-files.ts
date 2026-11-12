import { posix } from "node:path"
import { portableJsonSchemas } from "../src/schemas/definitions"

/** Keep SDK schemas self-contained; generated authoring files use relative references. */
export function createPortableSchemaFiles(): Map<string, object> {
  const files = new Map<string, object>(Object.entries(portableJsonSchemas).map(([name, schema]) => [`${name}.json`, schema]))
  const { $defs, ...source } = portableJsonSchemas.source as typeof portableJsonSchemas.source & { $defs: Record<string, object> }
  const modules: Record<string, string[]> = {
    "source/feed.json": ["feedConfig"],
    "source/fields.json": ["jsonField", "htmlField", "jsonFields", "htmlFields"],
    "source/transforms.json": ["fieldTransforms"],
    "source/loaders.json": ["jsonLoader", "htmlLoader", "rssLoader", "customLoader", "resolvedLoader"],
    "source/metadata.json": ["feedMetadata", "jsonMetadataFields", "htmlMetadataFields", "radarMetadataFields"],
    "source/radar.json": ["radarRule"],
    "source/request-rules.json": ["requestRule"],
  }
  const owners = new Map(Object.entries(modules).flatMap(([file, names]) => names.map(name => [name, file] as const)))
  owners.set("params", "params.json")
  for (const name of Object.keys($defs)) {
    if (!owners.has(name)) throw new Error(`Missing schema module for ${name}`)
  }

  function rewrite(value: unknown, file: string): unknown {
    if (Array.isArray(value)) return value.map(child => rewrite(child, file))
    if (!value || typeof value !== "object") return value
    return Object.fromEntries(Object.entries(value).map(([key, child]) => {
      if (key !== "$ref" || typeof child !== "string" || !child.startsWith("#/$defs/")) return [key, rewrite(child, file)]
      const name = child.slice("#/$defs/".length)
      const owner = owners.get(name)
      if (!owner) throw new Error(`Unknown schema reference ${child}`)
      const target = owner === file ? "" : posix.relative(posix.dirname(file), owner)
      return [key, name === "params" ? target : `${target}#/$defs/${name}`]
    }))
  }

  files.set("source.json", rewrite(source, "source.json") as object)
  for (const [file, names] of Object.entries(modules)) {
    files.set(file, rewrite({
      $schema: source.$schema,
      $comment: source.$comment,
      $defs: Object.fromEntries(names.map(name => [name, $defs[name]])),
    }, file) as object)
  }
  return files
}
