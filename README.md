# NewsNext

NewsNext runs in your browser. An independent Go daemon serves the LAN Web UI
and runs moejs scripts. The native app provides a tray and Settings. This
monorepo also contains the CLI, browser extension and SDK.

```sh
bun install --frozen-lockfile
bun run dev
```

See [AGENTS.md](AGENTS.md) for architecture, configuration, development commands,
and validation requirements.
