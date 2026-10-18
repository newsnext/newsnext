const quoteShell = (value: string) => `'${value.replaceAll("'", "'\\''")}'`
export function launcherText(runtime: string, args: string[]) {
  return `#!/bin/sh\nexec ${[runtime, ...args].map(quoteShell).join(" ")} "$@"\n`
}
