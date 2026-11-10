interface AppProcess {
  exited: Promise<number>
  kill: (signal: "SIGTERM" | "SIGKILL") => void
}
interface RunningApp {
  executable: string
  process: AppProcess
  replaced: boolean
  stopping?: Promise<void>
}

// Compile and sign before stopping the owned App. Failed builds leave it running.
export function createAppRunner(options: {
  build: () => Promise<string>
  install: (application: string) => Promise<string>
  launch: (executable: string) => AppProcess
  onExit: (code: number) => void
  reportError: (error: unknown) => void
}, grace = 3000) {
  let app: RunningApp | undefined
  let closed = false

  function launch(executable: string): void {
    const current: RunningApp = { executable, process: options.launch(executable), replaced: false }
    app = current
    void current.process.exited.then((code) => {
      if (closed || current.replaced || app !== current) return
      app = undefined
      if (code === 75) launch(executable) // MyGo App.Relaunch.
      else options.onExit(code)
    }).catch((error: unknown) => {
      options.reportError(error)
      if (!closed && !current.replaced && app === current) options.onExit(1)
    })
  }

  function stop(current: RunningApp): Promise<void> {
    current.replaced = true
    current.stopping ??= (async () => {
      current.process.kill("SIGTERM")
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        const exited = await Promise.race([
          current.process.exited.then(() => true),
          new Promise<false>(resolve => timer = setTimeout(resolve, grace, false)),
        ])
        if (!exited) current.process.kill("SIGKILL")
        await current.process.exited
      } finally {
        clearTimeout(timer)
      }
    })()
    return current.stopping
  }

  return {
    async rebuild(): Promise<void> {
      const application = await options.build()
      if (closed) return
      const previous = app
      if (previous) await stop(previous)
      app = undefined
      if (closed) return
      let executable: string
      try {
        executable = await options.install(application)
      } catch (error) {
        if (!closed && previous) launch(previous.executable)
        throw error
      }
      if (!closed) launch(executable)
    },
    async close(): Promise<void> {
      closed = true
      if (app) await stop(app)
    },
  }
}
