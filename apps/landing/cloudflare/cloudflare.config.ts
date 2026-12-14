export default {
  worker: {
    name: "newsnext-landing",
    compatibilityDate: "2026-08-16",
    compatibilityFlags: ["nodejs_compat"],
    entrypoint: "@tanstack/solid-start/server-entry",
    workersDev: false,
    domains: ["newsnext.app"],
  },
}
