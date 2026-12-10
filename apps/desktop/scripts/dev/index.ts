import process from "node:process"
import { binaryPath } from "mygo-cli"
import { mygoBuildEnvironment } from "../build/build-context"
import { desktopResourceInputs, prepareDesktopResources } from "../build/prepare-resources"

// Drop retired shell resources once, before MyGo begins reading/watching them.
// Web and daemon publication are owned by their Turbo tasks.
await prepareDesktopResources(desktopResourceInputs(), "shell")
const child = Bun.spawn([binaryPath(), "dev"], { env: mygoBuildEnvironment(), stdin: "inherit", stdout: "inherit", stderr: "inherit" })
const interrupt = () => child.kill("SIGINT")
const terminate = () => child.kill("SIGTERM")
process.once("SIGINT", interrupt)
process.once("SIGTERM", terminate)
try {
  process.exitCode = await child.exited
} finally {
  process.removeListener("SIGINT", interrupt)
  process.removeListener("SIGTERM", terminate)
}
