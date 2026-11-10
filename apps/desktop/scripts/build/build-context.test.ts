import { spawnSync } from "node:child_process"
import { resolve } from "node:path"
import process from "node:process"
import { expect, it } from "vitest"

it.each([
  { production: "0", verification: "0", packaged: "0", name: "NewsNext", identifier: "app.newsnext.desktop", directory: ".generated" },
  { production: "0", verification: "0", packaged: "1", developmentUrl: "http://127.0.0.1:3012", name: "NewsNext Dev", identifier: "app.newsnext.desktop.dev", directory: ".generated/live" },
  { production: "0", verification: "0", packaged: "1", name: "NewsNext Dev", identifier: "app.newsnext.desktop.dev", directory: ".generated/development" },
  { production: "1", verification: "0", packaged: "1", name: "NewsNext", identifier: "app.newsnext.desktop", directory: ".generated/production" },
  { production: "0", verification: "1", packaged: "1", name: "NewsNext Dev", identifier: "app.newsnext.desktop.dev.verification", directory: ".generated/verification" },
])("isolates every resource in $directory", ({ production, verification, packaged, developmentUrl, name, identifier, directory }) => {
  const result = spawnSync(process.execPath, ["-e", `import config from './mygo.config.ts'; console.log(JSON.stringify({name: config.name, identifier: config.identifier, icon: config.icon, resources: config.resources}))`], {
    cwd: resolve(import.meta.dirname, "../.."),
    encoding: "utf8",
    env: { ...process.env, NEWSNEXT_DESKTOP_PRODUCTION: production, NEWSNEXT_DESKTOP_VERIFY: verification, NEWSNEXT_DESKTOP_PACKAGED: packaged, NEWSNEXT_DEV_WEB_URL: developmentUrl ?? "", NEWSNEXT_UPDATE_PUBLIC_KEY: "" },
  })
  expect(result.status, result.stderr).toBe(0)
  expect(JSON.parse(result.stdout)).toEqual({
    name,
    identifier,
    icon: `${directory}/icon.png`,
    resources: [`${directory}/resources/app`, `${directory}/resources/bin`, `${directory}/resources/build.json`, `${directory}/tray.png`, `${directory}/native`],
  })
})
