import { spawn } from "node:child_process"
import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import process from "node:process"
import { fileURLToPath } from "node:url"

const root = new URL("../", import.meta.url)
const manifest = JSON.parse(await readFile(new URL("dist/package.json", root), "utf8"))
const workspace = JSON.parse(await readFile(new URL("../../package.json", root), "utf8"))
const temporary = await mkdtemp(join(tmpdir(), "newsnext-sdk-package-"))

async function run(args: string[], cwd: string): Promise<void> {
  const child = spawn(process.execPath, args, { cwd, stdio: "inherit" })
  const code = await new Promise<number | null>((resolve, reject) => {
    child.once("error", reject)
    child.once("exit", resolve)
  })
  if (code !== 0) throw new Error(`${args.join(" ")} exited with ${code}`)
}

try {
  await run(["pm", "pack", "--destination", temporary], fileURLToPath(new URL("dist/", root)))
  const tarball = join(temporary, `${manifest.name.replace(/^@/, "").replace("/", "-")}-${manifest.version}.tgz`)
  await writeFile(join(temporary, "package.json"), JSON.stringify({
    type: "module",
    dependencies: { "@newsnext/sdk": `file:${tarball}` },
    devDependencies: { "@types/bun": workspace.devDependencies["@types/bun"] },
  }))
  await copyFile(new URL("test/package-consumer.ts", root), join(temporary, "consumer.ts"))
  await writeFile(join(temporary, "tsconfig.json"), JSON.stringify({
    compilerOptions: {
      target: "ES2022",
      module: "ESNext",
      moduleResolution: "Bundler",
      strict: true,
      noEmit: true,
      skipLibCheck: false,
      types: ["bun"],
      lib: ["ES2022", "DOM"],
    },
    include: ["consumer.ts"],
  }))
  await run(["install", "--ignore-scripts"], temporary)
  await run(["check"], temporary)
  console.log("Packed SDK public APIs and declarations verified outside the workspace")
} finally {
  await rm(temporary, { recursive: true, force: true })
}
