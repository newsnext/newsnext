export function newsnextUi() {
  return {
    name: "newsnext-ui",
    config: () => ({ optimizeDeps: { exclude: ["@ui-sdk/core"] } }),
  }
}
