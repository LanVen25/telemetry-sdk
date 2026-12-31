// Telemetry for a public website. The one file such a site carries: no React, no storage, no
// cookies. The real SDK is the hosted script (telemetry/CLAUDE.md, "The SDK is one hosted script").
//
// It is fetched after the page has loaded and gone quiet, so it never slows a page down, and
// errors from before then are kept and handed over. If it never arrives nothing happens.
const SDK_URL = 'https://telemetry.venneir.com/sdk/latest.js'

/** `host` is the live address; anywhere else (previews, a developer's machine) this does nothing. */
export function startTelemetry({ host, ...options }) {
  if (location.hostname !== host && !options.enabledInDev) return

  const early = []
  const keep = event => { if (early.length < 20) early.push(event) }
  addEventListener('error', keep)
  addEventListener('unhandledrejection', keep)

  // Chrome opens a page before the link is clicked. Its timings start then, so they are left out.
  const prerendered = Boolean(document.prerendering)

  const start = () =>
    import(/* @vite-ignore */ SDK_URL)
      .then(sdk => sdk.initTelemetry({ ...options, publicSite: true, reportButton: false, nudgeUrl: '', performance: !prerendered, early }))
      .catch(() => {})
      .then(() => {
        removeEventListener('error', keep)
        removeEventListener('unhandledrejection', keep)
      })
  const whenQuiet = () => (window.requestIdleCallback ? requestIdleCallback(start, { timeout: 4000 }) : setTimeout(start, 1500))
  const afterLoad = () => (document.readyState === 'complete' ? whenQuiet() : addEventListener('load', whenQuiet, { once: true }))
  if (prerendered) document.addEventListener('prerenderingchange', afterLoad, { once: true })
  else afterLoad()
}
