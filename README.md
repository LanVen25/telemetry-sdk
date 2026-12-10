# @venneir/telemetry

Browser SDK for Telemetry. Source of truth: this repo. Apps install a tagged version.

```bash
npm install github:LanVen25/telemetry-sdk#v1.0.0
```

Releases: bump `version`, commit, `git tag vX.Y.Z`, push with tags, then bump the tag in each app
(`node ../telemetry/scripts/bump-sdk.mjs vX.Y.Z`). Private repo: Vercel builds need `GH_TOKEN`
(see the Telemetry CLAUDE.md).

Usage and options: see `index.js` header and `index.d.ts`.
