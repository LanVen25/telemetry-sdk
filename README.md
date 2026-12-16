# @venneir/telemetry

Browser SDK for Telemetry. Source of truth: this repo. Apps install a tagged version.

```bash
npm install git+https://github.com/LanVen25/telemetry-sdk.git#v1.0.0
```

Releases: bump `version`, commit, `git tag vX.Y.Z`, push with tags, then bump the tag in each app
(`node ../telemetry/scripts/bump-sdk.mjs vX.Y.Z`). Public repo, so builds need no token. Never commit a secret here.


Usage and options: see `index.js` header and `index.d.ts`.

## Nudge

Staff can nudge each other from the bug button. A nudge reaches every app and tab the person has open: the
bug mark dances, a card appears beside it, and "Got it" in one place clears it in all of them.

Who counts as staff is a list a super admin keeps in the Telemetry dashboard (Staff). The SDK identifies the
signed in person by the email passed to `setTelemetryUser`; only an address on that list sees Nudge.
Delivery is a Supabase Realtime broadcast channel per person, opened by the SDK itself (no dependency).
Pass `nudgeUrl: ''` to `initTelemetry` to turn it off for an app.
