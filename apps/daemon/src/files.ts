import { Buffer } from "node:buffer"
import { readdir, realpath, stat } from "node:fs/promises"
import { isAbsolute, relative, resolve, sep } from "node:path"

export const validId = (value: string) => /^[\w-]+$/.test(value)
export async function directories(root: string) {
  try {
    return (await readdir(root, { withFileTypes: true })).filter(entry => entry.isDirectory() && validId(entry.name)).map(entry => entry.name).sort()
  } catch (error) {
    if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return []
    throw error
  }
}
export async function safeFile(root: string, name: string) {
  if (!name || isAbsolute(name) || name.split(/[\\/]/).some(segment => !segment || segment === ".." || segment === ".")) throw Object.assign(new Error("File path must stay inside its directory"), { code: "EINVAL" })
  const parent = await realpath(root)
  const path = await realpath(resolve(parent, name))
  const rel = relative(parent, path)
  if (rel.startsWith(`..${sep}`) || rel === ".." || isAbsolute(rel) || !(await stat(path)).isFile()) throw Object.assign(new Error("File path must name a file inside its directory"), { code: "EINVAL" })
  return path
}
export async function readBounded(path: string, limit = 16 * 1024 * 1024) {
  const file = Bun.file(path)
  if ((await file.stat()).size > limit) throw Object.assign(new Error("File exceeds size limit"), { code: "EFBIG" })
  const content = Buffer.from(await file.arrayBuffer())
  if (content.length > limit) throw Object.assign(new Error("File exceeds size limit"), { code: "EFBIG" })
  return content
}
export async function fileHash(path: string) {
  try {
    return new Bun.CryptoHasher("sha256").update(await readBounded(path, 64 * 1024 * 1024)).digest("hex")
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null
    throw error
  }
}
export async function exists(path: string) {
  try {
    await stat(path)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false
    throw error
  }
}
export async function readJson(path: string): Promise<unknown> {
  return JSON.parse((await readBounded(path)).toString("utf8"))
}
