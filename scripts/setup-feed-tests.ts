import type { TestProject } from "vitest/node"
import { execFileSync } from "node:child_process"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import process from "node:process"
import { fileURLToPath } from "node:url"
import "./test-feed-context"

export default async function setup(project: TestProject) {
  const directory = await mkdtemp(join(tmpdir(), "newsnext-feed-tests-"))
  try {
    const binary = join(directory, process.platform === "win32" ? "feed-host.exe" : "feed-host")
    execFileSync("go", ["test", "-c", "-o", binary, "./internal/server"], { cwd: fileURLToPath(new URL("../apps/daemon", import.meta.url)), stdio: "inherit" })
    project.provide("feedHost", binary)
    return () => rm(directory, { recursive: true, force: true })
  } catch (error) {
    await rm(directory, { recursive: true, force: true })
    throw error
  }
}
