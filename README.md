<picture>
  <source media="(max-width: 640px)" srcset="apps/extension/public/icon/icon.svg" width="0" height="0">
  <source srcset="apps/extension/public/icon/icon.svg" width="160" height="160">
  <img src="apps/extension/public/icon/icon.svg" alt="NewsNext app icon" align="left" hspace="20">
</picture>

<h3>NewsNext</h3>

<em>Your personal dashboard. Live updates. Track changes. Spot trends.</em>

<a href="https://tally.so/r/yPBBYg"><strong>Join the waitlist →</strong></a>

<br clear="all">
<br clear="all">

NewsNext is the official successor to [NewsNow](https://github.com/newsnext/newsnow).
[Join the waitlist](https://tally.so/r/yPBBYg) to get notified when NewsNext launches.

**NewsNext is in early development. Expect frequent breaking changes.**

The standalone [Web UI](apps/web) connects to a local Go daemon that runs your feeds.
The daemon can also serve the dashboard directly.
The desktop app opens the dashboard in a single window and provides a tray menu and native settings. This repository also
includes the [browser extension](apps/extension), [CLI](apps/cli), and [SDK](packages/sdk).

## Development

See [AGENTS.md](AGENTS.md) for the required Bun version, setup instructions, and validation commands.

```sh
bun install --frozen-lockfile
bun run dev
# Standalone Web UI in a separate terminal
bun run dev:web
```
