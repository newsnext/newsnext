import process from "node:process"
import { createAppRunner } from "./app-runner"
import { waitForDevelopmentServer } from "./frontend"
import { createMacOSDevelopmentApp } from "./macos-app"
import { createRebuildQueue } from "./rebuild-queue"
import { macOSDesktopInputRoots, watchDesktopInput } from "./watched-inputs"

const application = createMacOSDevelopmentApp()
const lifetime = new AbortController()
let finish: (code: number) => void
const exited = new Promise<number>(resolve => finish = resolve)
const runner = createAppRunner({
  async build() {
    await waitForDevelopmentServer(application.developmentUrl, lifetime.signal)
    return application.prepare()
  },
  install: application.install,
  launch: application.launch,
  onExit: (code) => {
    if (code === 0) finish(0)
    else console.error(`Development App exited (${code}); save a change to rebuild`)
  },
  reportError: console.error,
})
const rebuilds = createRebuildQueue(() => runner.rebuild(), (error) => {
  if (!lifetime.signal.aborted) console.error(error)
})
const watchers = macOSDesktopInputRoots.map(path => watchDesktopInput(application.root, path, rebuilds.schedule))
const stop = () => {
  lifetime.abort()
  finish(0)
}
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, stop)
rebuilds.schedule("full")
console.log("Watching native/runtime inputs; Web changes use Vite HMR")
const code = await exited
lifetime.abort()
for (const watcher of watchers) watcher.close()
await Promise.all([rebuilds.close(), runner.close()])
for (const signal of ["SIGINT", "SIGTERM"] as const) process.removeListener(signal, stop)
process.exitCode = code
