import { describe, expect, it, vi } from "vitest"
import { createAppRunner } from "./app-runner"

function processFixture() {
  let exit!: (code: number) => void
  const exited = new Promise<number>(resolve => exit = resolve)
  return { exit, exited, kill: vi.fn<(signal: "SIGTERM" | "SIGKILL") => void>(() => exit(0)) }
}

function fixture() {
  const processes: ReturnType<typeof processFixture>[] = []
  const events: string[] = []
  const options = {
    build: vi.fn(async () => {
      events.push("build")
      return "built.app"
    }),
    install: vi.fn(async () => {
      events.push("install")
      return "installed.app/executable"
    }),
    launch: vi.fn(() => {
      events.push("launch")
      const child = processFixture()
      child.kill.mockImplementation(() => {
        events.push("stop")
        child.exit(0)
      })
      processes.push(child)
      return child
    }),
    onExit: vi.fn(),
    reportError: vi.fn(),
  }
  return { processes, events, options, runner: createAppRunner(options) }
}

describe("signed development App lifecycle", () => {
  it("keeps the current App on a failed build and drains it before installing a successful build", async () => {
    const { runner, options, processes, events } = fixture()
    await runner.rebuild()
    options.build.mockRejectedValueOnce(new Error("compiler failure"))
    await expect(runner.rebuild()).rejects.toThrow("compiler failure")
    expect(processes[0].kill).not.toHaveBeenCalled()
    expect(options.launch).toHaveBeenCalledTimes(1)
    events.length = 0
    await runner.rebuild()
    expect(events).toEqual(["build", "stop", "install", "launch"])
    expect(options.onExit).not.toHaveBeenCalled()
    await runner.close()
  })

  it("restores the previous executable when installation fails", async () => {
    const { runner, options } = fixture()
    await runner.rebuild()
    options.install.mockRejectedValueOnce(new Error("registration failure"))
    await expect(runner.rebuild()).rejects.toThrow("registration failure")
    expect(options.launch).toHaveBeenNthCalledWith(2, "installed.app/executable")
    expect(options.onExit).not.toHaveBeenCalled()
    await runner.close()
  })

  it("never installs or launches a build that finishes after shutdown", async () => {
    const { runner, options, processes } = fixture()
    await runner.rebuild()
    let complete!: (application: string) => void
    options.build.mockImplementationOnce(() => new Promise(resolve => complete = resolve))
    const rebuilding = runner.rebuild()
    await runner.close()
    complete("late.app")
    await rebuilding
    expect(processes[0].kill).toHaveBeenCalledExactlyOnceWith("SIGTERM")
    expect(options.install).toHaveBeenCalledTimes(1)
    expect(options.launch).toHaveBeenCalledTimes(1)
  })

  it("honors MyGo's explicit relaunch code and otherwise forwards App exit", async () => {
    const { runner, options, processes } = fixture()
    await runner.rebuild()
    processes[0].exit(75)
    await vi.waitFor(() => expect(options.launch).toHaveBeenCalledTimes(2))
    expect(options.onExit).not.toHaveBeenCalled()
    processes[1].exit(0)
    await vi.waitFor(() => expect(options.onExit).toHaveBeenCalledExactlyOnceWith(0))
    await runner.close()
  })

  it("escalates only the owned App after its shutdown grace expires", async () => {
    vi.useFakeTimers()
    try {
      const child = processFixture()
      child.kill.mockImplementation((signal) => {
        if (signal === "SIGKILL") child.exit(0)
      })
      const runner = createAppRunner({ build: async () => "app", install: async () => "exe", launch: () => child, onExit: vi.fn(), reportError: vi.fn() }, 3000)
      await runner.rebuild()
      const closing = runner.close()
      expect(child.kill).toHaveBeenCalledExactlyOnceWith("SIGTERM")
      await vi.advanceTimersByTimeAsync(3000)
      await closing
      expect(child.kill.mock.calls).toEqual([["SIGTERM"], ["SIGKILL"]])
    } finally {
      vi.useRealTimers()
    }
  })
})
