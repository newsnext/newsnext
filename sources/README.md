# Built-in Sources

Source Providers are maintained directly in this app and packaged with the CLI.
Registry management and synchronized registry loading are temporarily disabled.

Use `<provider>.json`, `<provider>.js`, `<provider>.mjs`, or
`<provider>/index.js` (also `.mjs`). Provider IDs come from file or directory names.
The daemon scans this directory automatically and resolves definitions with the
app's SDK. No separate package, generated index, or registry checkout is needed.
Local configuration Sources override plugin and built-in Providers as a whole.
Do not include credentials or personal configuration.

Validate from the app root with `bun run sources:validate`.
Validation resolves definitions without fetching data or generating files.
