import { spawnSync } from "node:child_process"
import { resolve } from "node:path"
import process from "node:process"
import { expect, it } from "vitest"

it.each([
  { production: "0", verification: "0", directory: ".generated" },
  { production: "1", verification: "0", directory: ".generated/production" },
  { production: "0", verification: "1", directory: ".generated/verification" },
])("isolates every resource in $directory", ({ production, verification, directory }) => {
  const result = spawnSync(process.execPath, ["-e", `import config from './mygo.config.ts'; console.log(JSON.stringify({icon: config.icon, resources: config.resources}))`], {
    cwd: resolve(import.meta.dirname, "../.."),
    encoding: "utf8",
    env: { ...process.env, NEWSNEXT_DESKTOP_PRODUCTION: production, NEWSNEXT_DESKTOP_VERIFY: verification, NEWSNEXT_DEV_WEB_URL: "", NEWSNEXT_UPDATE_PUBLIC_KEY: "" },
  })
  expect(result.status, result.stderr).toBe(0)
  expect(JSON.parse(result.stdout)).toEqual({
    icon: `${directory}/icon.png`,
    resources: [`${directory}/resources/app`, `${directory}/resources/bin`, `${directory}/resources/build.json`, `${directory}/tray.png`, `${directory}/native`],
  })
})
