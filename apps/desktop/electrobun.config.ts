import type { ElectrobunConfig } from "electrobun"

const runtimePackages = ["application", "date-parser", "internal-contracts", "sdk", "shared", "source-engine"]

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
    watch: [
      "scripts",
      "tray.svg",
      "../../packages/ui/src/assets/brand/icon.svg",
      "../daemon/src",
      "../daemon/package.json",
      "../daemon/assets",
      "../daemon/scripts/build.ts",
      "../cli/src",
      "../cli/package.json",
      ...runtimePackages.flatMap(name => [`../../packages/${name}/src`, `../../packages/${name}/package.json`]),
      "../../bun.lock",
    ],
    // Asset hooks write these on every build; they must not retrigger watch.
    watchIgnore: [".generated/**", ".hutch/**"],
    mac: { bundleCEF: false, icons: ".generated/icon.iconset", createDmg: false },
    win: { bundleCEF: false, icon: ".generated/icon.png" },
    linux: { bundleCEF: false, icon: ".generated/icon.png" },
  },
  scripts: { preBuild: "./scripts/pre-build.ts" },
  runtime: { exitOnLastWindowClosed: false },
} satisfies ElectrobunConfig
