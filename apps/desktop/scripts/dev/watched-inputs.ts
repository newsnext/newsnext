export function desktopInputChange(root: string, filename: string): "full" | "runtime" | undefined {
  const path = filename.replaceAll("\\", "/")
  if ((root === "scripts" && path.startsWith("verify/"))
    || ((root === "../daemon" || root === "../cli") && path.startsWith("dev/"))) {
    return
  }
  if (/(?:^|\/)(?:dist|node_modules|\.git|test|testdata)(?:\/|$)/.test(path)
    || /\.gen\.|\.tsbuildinfo$|_test\.go$|\.(?:test|spec)\.[cm]?[jt]sx?$/.test(path)) {
    return
  }

  return root === "scripts" || root === "src/assets/tray.svg" || root.includes("assets/brand") || path.endsWith(".mm")
    ? "full"
    : "runtime"
}
