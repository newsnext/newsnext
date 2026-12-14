import { execFileSync } from "node:child_process"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import process from "node:process"
import { fileURLToPath } from "node:url"

const directory = await mkdtemp(join(tmpdir(), "newsnext-feed-tests-"))
try {
  const binary = join(directory, process.platform === "win32" ? "feed-host.exe" : "feed-host")
  execFileSync("go", ["test", "-c", "-o", binary, "./internal/server"], {
    cwd: fileURLToPath(new URL("../apps/daemon", import.meta.url)),
    stdio: "inherit",
  })
  const test = Bun.spawn([process.execPath, "test", "--conditions=browser", "--conditions=development", "--parallel=6", ...process.argv.slice(2)], {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    env: { ...process.env, NEWSNEXT_TEST_FEED_HOST: binary },
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
  })
  process.exitCode = await test.exited
} finally {
  await rm(directory, { recursive: true, force: true })
}
