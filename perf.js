// ─────────────────────────────────────────────────────────────────────────────
// perf — Web Vitals and request timing, per page load
//
// Measures what a person actually waited for, on their own device, which is the
// only speed that matters and the one a developer's laptop never shows:
//
//   LCP  when the main content appeared
//   FCP  when anything appeared
//   TTFB when the server first answered
//   INP  how slow the page was to react to a tap or a key
//   CLS  how much the layout jumped around
//
// Plus a compact list of the requests the page made (method, host and path,
// status, when, how long). No query strings, no ids, no bodies: the same rule
// the breadcrumbs follow.
//
// No dependency on the web-vitals package: these five are PerformanceObserver
// entries and a handful of lines each, and the SDK is vendored into six apps.
//
// Reported when the tab is hidden, which is the last moment the numbers are
// final enough to be worth sending, and again (up to MAX_REPORTS) if the tab is
// hidden later, because INP and CLS keep growing. A repeat carries the same
// trace_id, so the collector replaces the row instead of counting a second load.
//
// Trace propagation is opt in. A request to a URL matching `tracePropagationTargets`
// carries an `x-telemetry-trace` header, which an edge function wrapped in
// withTelemetry reads so its server span joins this page load. The header is
// never added by default: a cross origin target must allow it in its CORS
// Access-Control-Allow-Headers, or the browser will refuse the request itself.
// ─────────────────────────────────────────────────────────────────────────────

import { scrubText } from './scrub.js'

const MAX_SPANS = 60
const MAX_REPORTS = 5
export const TRACE_HEADER = 'x-telemetry-trace'

export function newId(hexChars) {
  let out = ''
  try {
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      const bytes = new Uint8Array(hexChars / 2)
      crypto.getRandomValues(bytes)
      for (const b of bytes) out += b.toString(16).padStart(2, '0')
      return out
    }
  } catch { /* fall through */ }
  while (out.length < hexChars) out += Math.floor(Math.random() * 16).toString(16)
  return out
}

const round = value => (typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : null)

/** Host plus at most four path segments, ids collapsed. Never a query string. */
function spanUrl(raw) {
  try {
    const url = new URL(raw, typeof location !== 'undefined' ? location.href : undefined)
    const path = url.pathname
      .split('/')
      .filter(Boolean)
      .slice(0, 4)
      .map(part => (/^\d+$/.test(part) || /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(part) ? ':id' : part))
      .join('/')
    return scrubText(`${url.host}/${path}`, 160)
  } catch {
    return null
  }
}

function deviceClass() {
  try {
    const ua = navigator.userAgent || ''
    if (/iPad|Tablet/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) return 'tablet'
    if (/Mobi|iPhone|Android/i.test(ua)) return 'mobile'
  } catch { /* fall through */ }
  return 'desktop'
}

function matches(target, href) {
  if (target instanceof RegExp) return target.test(href)
  return typeof target === 'string' && target.length > 0 && href.includes(target)
}

/**
 * Start measuring. `send(fields)` receives the finished measurement and is
 * responsible for delivery. Returns { traceId, recordRequest, traceHeaderFor,
 * teardown }.
 */
export function installPerf({ send, ingestUrl, tracePropagationTargets = [] }) {
  const traceId = newId(32)
  const noop = { traceId, recordRequest() {}, traceHeaderFor: () => null, teardown() {} }
  if (typeof window === 'undefined' || typeof PerformanceObserver === 'undefined') return noop

  const vitals = { lcp: null, fcp: null, ttfb: null, inp: null, cls: null }
  const spans = []
  const observers = []
  let navType = null
  let reports = 0
  let lastReportAt = 0

  const supported = (() => {
    try {
      return PerformanceObserver.supportedEntryTypes || []
    } catch {
      return []
    }
  })()

  const observe = (type, onEntries, extra) => {
    if (!supported.includes(type)) return
    try {
      const observer = new PerformanceObserver(list => {
        try {
          onEntries(list.getEntries())
        } catch { /* a measurement must never reach the app */ }
      })
      observer.observe({ type, buffered: true, ...extra })
      observers.push(observer)
    } catch { /* an unsupported option is not an error worth reporting */ }
  }

  try {
    const nav = performance.getEntriesByType('navigation')[0]
    if (nav) {
      vitals.ttfb = nav.responseStart
      navType = nav.type
    }
  } catch { /* leave null */ }

  // A tab opened in the background paints when someone looks at it, which says nothing
  // about how fast the page was.
  const openedHidden = document.visibilityState === 'hidden'

  observe('paint', entries => {
    if (openedHidden) return
    for (const entry of entries) if (entry.name === 'first-contentful-paint') vitals.fcp = entry.startTime
  })

  observe('largest-contentful-paint', entries => {
    if (openedHidden) return
    const last = entries[entries.length - 1]
    if (last) vitals.lcp = last.startTime
  })

  // CLS is the worst "session window" of shifts: shifts less than a second apart,
  // in a window no longer than five seconds. A sum over the whole life of the
  // page would punish a tab left open all day.
  if (supported.includes('layout-shift')) {
    vitals.cls = 0
    let windowValue = 0
    let windowStart = 0
    let lastShift = 0
    observe('layout-shift', entries => {
      for (const entry of entries) {
        if (entry.hadRecentInput) continue
        if (windowValue && entry.startTime - lastShift < 1000 && entry.startTime - windowStart < 5000) {
          windowValue += entry.value
        } else {
          windowStart = entry.startTime
          windowValue = entry.value
        }
        lastShift = entry.startTime
        if (windowValue > vitals.cls) vitals.cls = windowValue
      }
    })
  }

  // INP is close to the slowest interaction, ignoring one outlier per fifty so a
  // single freak does not define a long session. Only the slowest hundred are kept.
  const interactions = new Map()
  observe(
    'event',
    entries => {
      for (const entry of entries) {
        if (!entry.interactionId) continue
        const before = interactions.get(entry.interactionId) || 0
        if (entry.duration > before) interactions.set(entry.interactionId, entry.duration)
      }
      if (interactions.size > 150) {
        const keep = [...interactions.entries()].sort((a, b) => b[1] - a[1]).slice(0, 100)
        interactions.clear()
        for (const [id, duration] of keep) interactions.set(id, duration)
      }
      if (interactions.size) {
        const sorted = [...interactions.values()].sort((a, b) => b - a)
        vitals.inp = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length / 50))]
      }
    },
    { durationThreshold: 40 }
  )

  function recordRequest({ method, url, status, startedAt, ms }) {
    try {
      if (spans.length >= MAX_SPANS) return
      if (ingestUrl && String(url).startsWith(ingestUrl)) return
      const u = spanUrl(url)
      if (!u) return
      spans.push({ m: method, u, st: status, o: round(startedAt), d: round(ms) })
    } catch { /* swallow */ }
  }

  function traceHeaderFor(url) {
    try {
      if (!tracePropagationTargets.length) return null
      const href = new URL(url, location.href).href
      return tracePropagationTargets.some(t => matches(t, href)) ? `${traceId}-${newId(16)}` : null
    } catch {
      return null
    }
  }

  function report() {
    if (reports >= MAX_REPORTS) return
    // Closing a tab fires both visibilitychange and pagehide, a few ms apart.
    if (Date.now() - lastReportAt < 1000) return
    lastReportAt = Date.now()
    // A load that measured nothing at all (a prerender, an unsupported browser)
    // would only add a row of nulls.
    if (vitals.lcp == null && vitals.fcp == null && vitals.ttfb == null) return
    reports++
    let connection = null
    try {
      connection = navigator.connection?.effectiveType || null
    } catch { /* leave null */ }
    send({
      trace_id: traceId,
      nav_type: navType,
      lcp: round(vitals.lcp),
      fcp: round(vitals.fcp),
      ttfb: round(vitals.ttfb),
      inp: round(vitals.inp),
      cls: vitals.cls == null ? null : Math.round(vitals.cls * 1000) / 1000,
      device_class: deviceClass(),
      connection,
      spans,
    })
  }

  const onVisibility = () => {
    if (document.visibilityState === 'hidden') report()
  }
  document.addEventListener('visibilitychange', onVisibility)
  window.addEventListener('pagehide', report)

  return {
    traceId,
    recordRequest,
    traceHeaderFor,
    teardown() {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', report)
      for (const observer of observers) {
        try {
          observer.disconnect()
        } catch { /* swallow */ }
      }
    },
  }
}
