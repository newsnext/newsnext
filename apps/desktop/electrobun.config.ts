import type { ElectrobunConfig } from "electrobun"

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
    mac: { bundleCEF: false, icons: ".generated/icon.iconset", createDmg: false },
    win: { bundleCEF: false, icon: ".generated/icon.png" },
    linux: { bundleCEF: false, icon: ".generated/icon.png" },
  },
  runtime: { exitOnLastWindowClosed: false },
} satisfies ElectrobunConfig
