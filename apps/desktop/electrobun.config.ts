import type { ElectrobunConfig } from "electrobun"
import { resolve } from "node:path"

const runtimePackages = ["application", "date-parser", "internal-contracts", "sdk", "shared", "source-engine"]
const input = (path: string) => resolve(import.meta.dirname, path)
const runtimeRoots = [input("../daemon"), input("../cli"), ...runtimePackages.map(name => input(`../../packages/${name}`))]

export default {
  app: { name: "NewsNext", identifier: "app.newsnext.desktop", version: "1.0.0-alpha.2" },
  build: {
    mainProcess: "bun",
    bun: {
      entrypoint: "src/index.ts",
      minify: true,
    },
    copy: {
      ".generated/runtime": "daemon",
      ".generated/tray.png": "tray.png",
      ".generated/bridge.js": "desktop-bridge.js",
      ".generated/native": "native",
    },
    // Hutch watches each entry's parent directory. Canonical paths keep generated
    // output ignores effective when inputs live outside the desktop checkout.
    watch: [
      "scripts",
      "tray.svg",
      input("../../packages/ui/src/assets/brand/icon.svg"),
      input("../daemon/assets"),
      input("../daemon/scripts/build.ts"),
      ...runtimeRoots.flatMap(root => [resolve(root, "src"), resolve(root, "package.json")]),
    ],
    // Do not watch repository-root files such as bun.lock: their parent expands
    // the scan to the entire monorepo, including Web HMR and build outputs.
    watchIgnore: [".generated/**", ".hutch/**", ...runtimeRoots.map(root => `${resolve(root, "dist")}/**`)],
    mac: { bundleCEF: false, icons: ".generated/icon.iconset", createDmg: false },
    win: { bundleCEF: false, icon: ".generated/icon.png" },
    linux: { bundleCEF: false, icon: ".generated/icon.png" },
  },
  scripts: { preBuild: "./scripts/pre-build.ts" },
  runtime: { exitOnLastWindowClosed: false },
} satisfies ElectrobunConfig
