import { spawnSync } from "node:child_process"
import { resolve } from "node:path"
import process from "node:process"
import { expect, it } from "vitest"

function inspect(mode: string) {
  return spawnSync(process.execPath, ["-e", `import config from './mygo.config.ts'; import {developmentUrl} from './scripts/build/build-context.ts'; console.log(JSON.stringify({name: config.name, identifier: config.identifier, icon: config.icon, slug: config.slug, out: config.out, developmentUrl, resources: config.resources}))`], {
    cwd: resolve(import.meta.dirname, "../.."),
    encoding: "utf8",
    env: { ...process.env, NEWSNEXT_DESKTOP_MODE: mode, NEWSNEXT_DESKTOP_STAGING: "", NEWSNEXT_DEV_WEB_URL: "http://127.0.0.1:3012", NEWSNEXT_UPDATE_PUBLIC_KEY: "" },
  })
}

it.each([
  { mode: "native", name: "NewsNext", identifier: "app.newsnext.desktop", directory: ".generated/dev", out: "build/development", developmentUrl: "http://127.0.0.1:3012/" },
  { mode: "development", name: "NewsNext Dev", identifier: "app.newsnext.desktop.dev", directory: ".generated/development", out: "build/development" },
  { mode: "production", name: "NewsNext", identifier: "app.newsnext.desktop", directory: ".generated/production", out: "build" },
  { mode: "verification", name: "NewsNext Dev", identifier: "app.newsnext.desktop.dev.verification", directory: ".generated/verification", out: "build/verification" },
])("isolates every resource in $directory", ({ mode, name, identifier, directory, out, developmentUrl }) => {
  const result = inspect(mode)
  expect(result.status, result.stderr).toBe(0)
  expect(JSON.parse(result.stdout)).toEqual({
    name,
    identifier,
    icon: `${directory}/icon.png`,
    slug: mode === "native" || mode === "production" ? "newsnext" : "newsnext-dev",
    out,
    ...(developmentUrl ? { developmentUrl } : {}),
    resources: [`${directory}/resources/app`, `${directory}/resources/bin`, `${directory}/resources/build.json`, `${directory}/tray.png`, `${directory}/native`],
  })
})

it("rejects an unknown build mode before packaging", () => {
  const result = inspect("typo")
  expect(result.status).not.toBe(0)
  expect(result.stderr).toContain("Unknown desktop build mode")
})
