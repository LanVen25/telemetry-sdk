# @venneir/telemetry

Browser SDK for Telemetry. Source of truth: this repo. Apps install a tagged version.

```bash
npm install git+https://github.com/LanVen25/telemetry-sdk.git#v1.0.0
```

Releases: bump `version`, commit, `git tag vX.Y.Z`, push with tags, then bump the tag in each app
(`node ../telemetry/scripts/bump-sdk.mjs vX.Y.Z`). Public repo, so builds need no token. Never commit a secret here.


Usage and options: see `index.js` header and `index.d.ts`.

## Nudge

Nudge is on by default. It posts to the `tel-nudge` function next to your `ingestUrl`, and the
receiver on the team's PC (`telemetry/nudge/knock.py`) polls it. The button offers Nudge only while
the receiver is online. Pass `nudgeUrl: ''` to `initTelemetry` to turn it off for an app.
