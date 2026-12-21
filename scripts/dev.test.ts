import { spawn } from "node:child_process"
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import process from "node:process"
import { setTimeout } from "node:timers/promises"
import { expect, it } from "bun:test"

const workspace = resolve(import.meta.dirname, "..")

it("watches the Bun development workflow without restarting the shell or publishing failed builds", async () => {
  const root = await mkdtemp(join(tmpdir(), "newsnext-dev-"))
  const write = async (path: string, content: string) => {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), content)
  }
  const { scripts: commands } = JSON.parse(await readFile(join(workspace, "package.json"), "utf8"))
  await write("package.json", JSON.stringify({ scripts: commands }))
  await write("task.ts", `
import { appendFileSync, existsSync } from "node:fs"
import { join } from "node:path"
const [owner, task, part] = process.argv.slice(2)
const root = process.env.NEWSNEXT_TASK_FIXTURE
appendFileSync(join(root, "events"), owner + "#" + (part ?? task) + "\\n")
if (owner === "@newsnext/web" && task === "build" && existsSync(join(root, ".cache/fail-web"))) process.exit(1)
if (part === "server" && existsSync(join(root, ".cache/fail-server"))) process.exit(1)
if (task === "build") while (existsSync(join(root, ".cache/hold"))) await Bun.sleep(20)
if (task === "dev") setInterval(() => {}, 1000)
`)
  for (const owner of ["scripts", "apps/web", "apps/desktop"]) {
    const path = `${owner}/package.json`
    const data = JSON.parse(await readFile(join(workspace, path), "utf8"))
    const scripts = Object.fromEntries(Object.keys(data.scripts ?? {}).map(task => [task, `bun "${join(root, "task.ts")}" ${data.name} ${task}`]))
    await write(path, JSON.stringify({ name: data.name, private: true, scripts }))
  }
  for (const path of ["apps/web/src/view.ts", "apps/daemon/internal/server/service.go", "scripts/cli/build.ts", "scripts/daemon/build.ts"]) await write(path, "initial")
  const child = spawn(process.execPath, [join(import.meta.dirname, "dev.ts")], {
    cwd: root,
    env: { ...process.env, NEWSNEXT_TASK_FIXTURE: root },
    stdio: ["ignore", "pipe", "pipe"],
  })
  let logs = ""
  child.stdout.on("data", data => logs += data.toString())
  child.stderr.on("data", data => logs += data.toString())
  const exited = new Promise(resolve => child.once("exit", resolve))
  const events = async () => (await readFile(join(root, "events"), "utf8").catch(() => "")).trim().split("\n").filter(Boolean)
  const waitFor = async (predicate: (events: string[]) => boolean) => {
    for (let attempt = 0; attempt < 150; attempt++) {
      if (predicate(await events())) return
      if (child.exitCode !== null) throw new Error(logs)
      await setTimeout(100)
    }
    throw new Error(`Development workflow did not settle:\n${logs}`)
  }
  try {
    await waitFor(events => events.includes("@newsnext/desktop#dev"))
    const initial = await events()
    for (const part of ["manifest", "assets", "cli", "daemon", "web", "server"]) {
      expect(initial).toContain(`@newsnext/desktop#${part}`)
      expect(initial.indexOf(`@newsnext/desktop#${part}`)).toBeLessThan(initial.indexOf("@newsnext/desktop#dev"))
    }
    await setTimeout(400)
    const change = async (path: string, expected: string[], atomic = false) => {
      const offset = (await events()).length
      await write(atomic ? `${path}.tmp` : path, `edit ${offset}`)
      if (atomic) await rename(join(root, `${path}.tmp`), join(root, path))
      if (expected.length) await waitFor(events => expected.every(task => events.slice(offset).includes(task)))
      await setTimeout(400)
      expect((await events()).slice(offset).sort()).toEqual([...expected].sort())
    }
    const web = ["@newsnext/web#build", "@newsnext/desktop#web"]
    await change("apps/web/src/view.ts", web)
    await change("apps/web/src/view.ts", web, true)
    const offset = (await events()).length
    await write(".cache/hold", "hold")
    await write("apps/web/src/view.ts", "start build")
    await waitFor(events => events.length > offset)
    await write("apps/web/src/view.ts", "edit while building")
    await write("apps/web/src/view.ts", "last edit")
    await setTimeout(350)
    expect((await events()).slice(offset)).toEqual(web.slice(0, 1))
    await rm(join(root, ".cache/hold"))
    await waitFor(events => events.length >= offset + 4)
    expect((await events()).slice(offset)).toEqual([...web, ...web])
    const beforeUnchangedWrite = await events()
    await write("apps/web/src/view.ts", await readFile(join(root, "apps/web/src/view.ts"), "utf8"))
    await setTimeout(400)
    expect(await events()).toEqual(beforeUnchangedWrite)
    await change("packages/ui/src/button.ts", web)
    const beforeDelete = (await events()).length
    await rm(join(root, "packages/ui/src/button.ts"))
    await waitFor(events => events.length >= beforeDelete + web.length)
    expect((await events()).slice(beforeDelete)).toEqual(web)
    await change("packages/ui/src/assets/brand/icon.svg", [...web, "@newsnext/desktop#build:assets", "@newsnext/desktop#assets"])
    await change("apps/web/README.md", [])
    await change("apps/web/src/view.test.ts", [])
    await change("apps/daemon/dist/source-executor.js", [])
    await change("apps/daemon/dist/eval-executor.js", [])
    const cli = ["@newsnext/tooling#build:cli", "@newsnext/desktop#cli"]
    const daemon = ["@newsnext/tooling#build:daemon", "@newsnext/desktop#daemon"]
    const server = "@newsnext/desktop#server"
    await change("apps/daemon/internal/server/service.go", [...cli, ...daemon, server])
    await change("scripts/cli/build.ts", [...cli, server])
    await change("scripts/daemon/build.ts", [...daemon, server])
    await change("skills/newsnext-sdk/SKILL.md", [...cli, server])
    await write(".cache/fail-server", "fail")
    await change("scripts/daemon/build.ts", [...daemon, server])
    await rm(join(root, ".cache/fail-server"))
    await change("apps/web/src/view.ts", [...web, server])
    await write(".cache/fail-web", "fail")
    await change("apps/web/src/view.ts", ["@newsnext/web#build"])
    await rm(join(root, ".cache/fail-web"))
    await change("apps/web/src/view.ts", web)
    expect((await events()).filter(task => task === "@newsnext/desktop#dev")).toHaveLength(1)
  } finally {
    child.kill("SIGTERM")
    await exited
    await rm(root, { recursive: true, force: true })
  }
}, 60_000)
