import { readFile } from "node:fs/promises"
import process from "node:process"
import { fileURLToPath } from "node:url"
import appPackage from "../../../../package.json" with { type: "json" }
import desktopPackage from "../../package.json" with { type: "json" }
import { releaseNotes, validateReleaseKeys } from "./updates.ts"

if (process.argv.length > 2) throw new Error("Signed release preparation accepts no arguments; uploading is a separate operation")

const root = new URL("../../", import.meta.url)
const publicKey = process.env.NEWSNEXT_UPDATE_PUBLIC_KEY
const privateKey = process.env.MYGO_UPDATER_PRIVATE_KEY
if (!publicKey || !privateKey) throw new Error("Set NEWSNEXT_UPDATE_PUBLIC_KEY and MYGO_UPDATER_PRIVATE_KEY before building a signed desktop release")
validateReleaseKeys(publicKey, privateKey)
if (desktopPackage.version !== appPackage.version) throw new Error("Desktop and application versions must match before a release")
releaseNotes(await readFile(new URL("../../../../CHANGELOG.md", import.meta.url), "utf8"), desktopPackage.version)
// Packaging includes the Go shell, Go server and moejs scripts, CLI and static Web resources.
// Uploading or publishing is a separate, explicit release operation.
const child = Bun.spawn(["bun", "scripts/build/index.ts"], {
  cwd: fileURLToPath(root),
  env: { ...process.env, NEWSNEXT_DESKTOP_PRODUCTION: "1", NEWSNEXT_DESKTOP_VERIFY: "0", NEWSNEXT_DEV_WEB_URL: "" },
  stdin: "inherit",
  stdout: "inherit",
  stderr: "inherit",
})
process.exit(await child.exited)
