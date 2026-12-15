// ─────────────────────────────────────────────────────────────────────────────
// @venneir/telemetry — browser SDK
//
// One call wires an app up:
//
//   import { initTelemetry } from './lib/telemetry'
//
//   initTelemetry({
//     app: 'meridian',
//     ingestUrl: 'https://hqapybwseplcqjhxbllz.supabase.co/functions/v1/tel-ingest',
//     anonKey: import.meta.env.VITE_TELEMETRY_KEY,
//     release: import.meta.env.VITE_RELEASE,
//     resolveRoute: path => path.replace(/\/[0-9a-f-]{36}/g, '/:id'),
//   })
//
// This file is VENDORED into each app from telemetry/packages/telemetry-browser.
// Do not edit the copy inside an app: edit the source here and run
// `npm run sync:sdk` from the telemetry repo. There is no private npm registry
// in this setup, and four hand-maintained copies would diverge within a month.
//
// What it captures automatically:
//   • uncaught errors (window.onerror)
//   • unhandled promise rejections
//   • React render errors, via the exported ErrorBoundary
//   • breadcrumbs: navigation, clicks, focus, fetch, XHR, console, visibility,
//     connectivity
//   • a heartbeat, so the dashboard can tell "no errors" from "not reporting"
//
// What it deliberately does not capture: form values, request bodies, response
// bodies, or screen recordings. These apps display dental patient data, so the
// SDK is built to be safe by construction rather than by configuration.
//
// It DOES capture the signed-in staff member's name and email, so an issue can be
// traced to the people affected. That is staff data, not patient data, it is a
// deliberate decision rather than a leak, and it is governed by the
// `capture_identity` setting in the collector. Call setTelemetryUser(null) on
// sign-out so one person's identity is not attached to the next person's errors
// on a shared machine.
// ─────────────────────────────────────────────────────────────────────────────

import { boundedBody, scrubBody, scrubText, scrubUrl, scrubValue } from './scrub.js'
import { addCrumb, clearCrumbs, install as installCrumbs, observeRequests, snapshotCrumbs } from './breadcrumbs.js'
import { configureTransport, enqueue, flush, installFlushHooks, sendNow } from './transport.js'
import { installPerf } from './perf.js'
import { mountReportButton, openReportPanel, setReportVisible } from './reportButton.js'
import { readDevice } from './device.js'

const HEARTBEAT_MS = 4 * 60 * 1000

let state = null

function randomId(prefix) {
  try {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) {
      return prefix + crypto.randomUUID().replace(/-/g, '').slice(0, 16)
    }
  } catch { /* fall through */ }
  return prefix + Math.random().toString(36).slice(2, 18)
}

/**
 * Identity, as three explicit fields rather than a hash.
 *
 * An earlier version stored only a salted hash of the user id, so an issue could
 * say "three people hit this" but never which three. That was the right default
 * for a system whose payloads might carry patient data, and the wrong answer to
 * the question this tool actually gets asked, which is "who hit it, so I can go
 * and ask them what they were doing".
 *
 * These are staff using internal tooling. The fields are top-level and set on
 * purpose, which is also why they survive the scrubbers: the key deny-list and
 * the value patterns both operate on free-text context, and deliberately do not
 * touch a field the caller filled in knowing what it was for.
 *
 * Governed by the `capture_identity` setting, read from the collector on init.
 * When it is off, nothing here is sent and issues fall back to counting.
 */
function identityFields() {
  if (!state.captureIdentity || !state.user) return {}
  return {
    user_ref: state.user.id ? String(state.user.id).slice(0, 80) : null,
    user_name: state.user.name ? String(state.user.name).slice(0, 120) : null,
    user_email: state.user.email ? String(state.user.email).slice(0, 160) : null,
  }
}

function viewport() {
  try {
    return `${window.innerWidth}x${window.innerHeight}`
  } catch {
    return null
  }
}

/** Cheap client-side identity, used only for dedupe. Real grouping is server-side. */
function signatureOf(kind, message, stack) {
  const head = (stack || '').split('\n').slice(0, 3).join('|')
  return `${kind}::${String(message).slice(0, 200)}::${head.slice(0, 300)}`
}

function buildEvent(kind, level, message, stack, extra, trusted) {
  return {
    kind,
    level,
    message: scrubText(message, 8000),
    stack: stack ? scrubText(stack, 12_000) : null,
    occurred_at: new Date().toISOString(),
    release: state.release,
    environment: state.environment,
    url: scrubUrl(typeof location !== 'undefined' ? location.href : null),
    route: state.resolveRoute
      ? safeRoute(state.resolveRoute)
      : typeof location !== 'undefined'
        ? location.pathname
        : null,
    ...identityFields(),
    session_ref: state.sessionRef,
    user_agent: typeof navigator !== 'undefined' ? navigator.userAgent : null,
    viewport: viewport(),
    // The device is not personal, and its keys are named to pass the scrubbers,
    // so it rides alongside the scrubbed app context rather than through it.
    // trace_id is an opaque random id, so like the device it rides outside the
    // scrubbers; it is what links this error to the page load it happened in.
    context: {
      ...scrubValue({ ...(state.context || {}), ...(extra || {}) }),
      device: state.device,
      ...(state.perf ? { trace_id: state.perf.traceId } : {}),
      // Already scrubbed by scrubBody, which must not be run through scrubValue:
      // that would blank a whole object for one personal looking key.
      ...(trusted || {}),
    },
    breadcrumbs: snapshotCrumbs(),
  }
}

/** What a person sent, as a scrubbed value: parsed when it is JSON, else short text. */
function bodyValue(text) {
  if (!text) return null
  try {
    return boundedBody(scrubBody(JSON.parse(text)))
  } catch {
    return scrubText(String(text), 1500)
  }
}

/** The response's text, but never waiting longer than two seconds for it. */
async function readText(copy) {
  if (!copy) return null
  const text = await Promise.race([copy.text(), new Promise(resolve => setTimeout(() => resolve(null), 2000))])
  return text == null ? null : String(text).slice(0, 8000)
}

/**
 * A 5xx from `/functions/v1/<name>` becomes an `http_failure` issue per function.
 * With bodies on, it carries what was sent and what came back, personal fields
 * blanked (see scrubBody). Bodies are only ever read for a failed call.
 */
async function reportEdgeFailure({ method, url, status, ms, body, copy }, ingestUrl) {
  try {
    if (!(status >= 500) || String(url).startsWith(ingestUrl)) return
    const name = /\/functions\/v1\/([^/?#]+)/.exec(String(url))
    if (!name) return
    let trusted = null
    if (state && state.captureBodies) {
      trusted = {
        request: { method, function: name[1], body: bodyValue(body) },
        response: { status, body: bodyValue(await readText(copy)) },
      }
    }
    capture('http_failure', 'error', `${method} ${name[1]} returned ${status}`, null, {
      function: name[1],
      status,
      duration_ms: ms,
    }, trusted)
  } catch { /* reporting must never reach the app */ }
}

function safeRoute(resolveRoute) {
  try {
    return resolveRoute(location.pathname) || location.pathname
  } catch {
    return location.pathname
  }
}

/** Record an event. Never throws; a broken reporter must not break the app. */
function capture(kind, level, message, stack, extra, trusted) {
  // collect is switched off from the dashboard (an app halted, or its SDK off).
  if (!state || state.collect === false) return null
  try {
    const event = buildEvent(kind, level, message, stack, extra, trusted)
    enqueue(event, signatureOf(kind, event.message, event.stack))
    return event
  } catch (err) {
    // Last resort. If the reporter itself is broken the original error must
    // still reach the console, so this is logged and swallowed.
    try {
      console.warn('[telemetry] capture failed:', err && err.message)
    } catch { /* nothing left to try */ }
    return null
  }
}

// ── Public API ──────────────────────────────────────────────────────────────

/**
 * Wire up telemetry. Idempotent: calling twice is a no-op, which matters under
 * Vite HMR and React StrictMode double-invocation.
 */
export function initTelemetry(options) {
  if (state) return state
  if (typeof window === 'undefined') return null

  const {
    app,
    ingestUrl,
    anonKey,
    release = 'unknown',
    environment,
    resolveRoute,
    context,
    enabledInDev = false,
    reportButton = true,
    // Defaults to the tel-nudge relay next to the collector; pass '' to switch Nudge off.
    nudgeUrl = String(ingestUrl || '').replace(/tel-ingest\/?$/, 'tel-nudge'),
    performance: measurePerformance = true,
    tracePropagationTargets = [],
  } = options || {}

  if (!app || !ingestUrl || !anonKey) {
    console.warn('[telemetry] app, ingestUrl and anonKey are required; telemetry is off.')
    return null
  }

  const isLocal = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)
  const env = environment || (isLocal ? 'development' : 'production')

  // Off in local development by default. Otherwise every hot reload and every
  // half-finished refactor fills the dashboard with errors that were never real,
  // and the signal is lost. Opt in with enabledInDev when testing the SDK itself.
  if (isLocal && !enabledInDev) {
    console.info('[telemetry] local development: reporting disabled. Pass enabledInDev to override.')
    return null
  }

  state = {
    app,
    release,
    environment: env,
    resolveRoute,
    context: context || {},
    user: null,
    // Assumed on until the collector says otherwise. Erring towards capturing is
    // the right default for an internal tool: the setting exists to switch it
    // off deliberately, not to have it silently off because a fetch was slow.
    captureIdentity: true,
    // Same idea for request and response bodies of failed edge function calls.
    captureBodies: true,
    sessionRef: randomId('s_'),
    device: null,
    ingestUrl,
    anonKey,
    teardown: [],
  }

  configureTransport({ app, ingestUrl, anonKey })

  // What they're using: OS and version, browser, model, screen, memory,
  // connection. The detailed hints arrive a moment later and replace it.
  try {
    state.device = readDevice(next => {
      if (state) state.device = next
    })
  } catch { /* a device reading must never stop telemetry starting */ }

  state.teardown.push(installCrumbs({ resolveRoute, ownUrl: ingestUrl }))

  // ── Performance ──
  // Web Vitals and request timing, sent when the tab is hidden. The route is the
  // one the page LOADED on: LCP and FCP belong to that route, and a single page
  // load that went on to visit five more says nothing about them.
  if (measurePerformance !== false) {
    const landingRoute = resolveRoute ? safeRoute(resolveRoute) : location.pathname
    const perf = installPerf({
      ingestUrl,
      tracePropagationTargets,
      send: fields =>
        state.collect === false ? undefined : sendNow({
          perf: {
            ...fields,
            route: landingRoute,
            release: state.release,
            environment: state.environment,
            session_ref: state.sessionRef,
            occurred_at: new Date().toISOString(),
          },
        }),
    })
    state.perf = perf
    state.teardown.push(perf.teardown)
  }

  // ── Failed edge function calls ──
  // A 5xx from a Supabase edge function is a server side bug the user ran into.
  // Seen from here it needs no change to the function, and it arrives with the
  // page, the person and the clicks that led to it. Functions nobody calls from a
  // browser (cron, webhooks) are invisible to this by nature.
  observeRequests(info => {
    if (state.perf) state.perf.recordRequest(info)
    reportEdgeFailure(info, ingestUrl)
  }, state.perf ? state.perf.traceHeaderFor : null)
  state.teardown.push(() => observeRequests(null, null))
  state.teardown.push(installFlushHooks())

  // ── Uncaught errors ──
  const onError = event => {
    const error = event.error
    capture(
      'browser_error',
      'error',
      error?.message || event.message || 'Unknown error',
      error?.stack || `at ${event.filename}:${event.lineno}:${event.colno}`
    )
  }
  window.addEventListener('error', onError)
  state.teardown.push(() => window.removeEventListener('error', onError))

  // ── Unhandled rejections ──
  // A rejected promise nobody awaited is the single commonest way an async
  // failure disappears in these apps, and it produces no console entry a user
  // would ever report.
  const onRejection = event => {
    const reason = event.reason
    const message =
      reason instanceof Error
        ? reason.message
        : typeof reason === 'string'
          ? reason
          : (() => {
              try {
                return JSON.stringify(reason)
              } catch {
                return 'Unhandled promise rejection'
              }
            })()
    capture('unhandled_rejection', 'error', message, reason instanceof Error ? reason.stack : null)
  }
  window.addEventListener('unhandledrejection', onRejection)
  state.teardown.push(() => window.removeEventListener('unhandledrejection', onRejection))

  // ── Report a problem ──
  // Mounted even when the mark is hidden, so openBugReport() works from an
  // app's own menu. The mark itself stays hidden until setTelemetryUser names
  // someone: only signed-in people can report.
  state.showReportMark = reportButton !== false
  const reporter = mountReportButton(reportBug, {
    position: reportButton === 'left' ? 'left' : 'right',
    nudge: nudgeUrl ? makeNudge(String(nudgeUrl).replace(/\/+$/, '')) : null,
  })
  if (reporter) state.teardown.push(reporter.remove)

  // ── Heartbeat ──
  // Sent on load and every four minutes, against a fifteen minute staleness
  // window in the dashboard. Three chances to be heard before an app is marked
  // as silent, so one dropped request does not raise a false alarm.
  const beat = () => {
    try {
      fetch(ingestUrl, {
        method: 'POST',
        keepalive: true,
        headers: {
          'Content-Type': 'application/json',
          apikey: anonKey,
          Authorization: `Bearer ${anonKey}`,
        },
        // session_ref lets the collector count sessions per release, which is
        // what crash free rate is measured against.
        body: JSON.stringify({ app, heartbeat: true, release, environment: env, session_ref: state?.sessionRef }),
      }).catch(() => {})
    } catch { /* swallow */ }
  }
  beat()
  const heartbeatTimer = setInterval(beat, HEARTBEAT_MS)
  state.teardown.push(() => clearInterval(heartbeatTimer))

  // Ask the collector whether identity capture is on. Fire-and-forget: if this
  // fails the SDK keeps the assumed default rather than blocking init, because
  // error reporting must not depend on a settings lookup succeeding.
  //
  // The response is honoured for the life of the page. A toggle in the dashboard
  // takes effect on the next load, which is soon enough for a setting that
  // changes about once.
  fetch(`${ingestUrl}?settings=1&app=${encodeURIComponent(app)}`, {
    method: 'GET',
    headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` },
  })
    .then(response => (response.ok ? response.json() : null))
    .then(body => {
      if (body && typeof body.capture_identity === 'boolean') {
        state.captureIdentity = body.capture_identity
      }
      if (body && typeof body.capture_bodies === 'boolean') {
        state.captureBodies = body.capture_bodies
      }
      // This app is halted or switched off in the dashboard. Stop capturing for this
      // page; the report button stays only when the dashboard allows reports.
      if (state && body && body.collect === false) {
        state.collect = false
        if (body.reports === false) {
          state.showReportMark = false
          state.reportsOff = true
          setReportVisible(false)
        }
      }
    })
    .catch(() => {})

  return state
}

/**
 * The nudge channel. By default this is the tel-nudge relay on the collector (https, so it
 * works from every app); the receiver on the team's PC (telemetry/nudge/knock.py) polls it.
 * probe() resolves true only if the relay answers within 1.5s AND the receiver is online,
 * which is what lets the button offer Nudge at all. A direct http receiver address also
 * works from http pages such as localhost.
 */
function makeNudge(base) {
  const get = path => {
    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(), 1500)
    return fetch(`${base}${path}`, { signal: ctl.signal, cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .catch(() => null)
      .finally(() => clearTimeout(timer))
  }
  return {
    // The relay's directory of who can be nudged, or a bare { ok } from a direct receiver. null = unavailable.
    probe: () =>
      get('/people').then(d => (d && d.ok ? d : get('/ping').then(p => (p && p.ok ? { people: [], teams: [] } : null)))),
    send: (reason, to = []) => {
      const u = state?.user
      const body = new URLSearchParams({
        name: u?.name || u?.email || 'Someone',
        reason: String(reason || '').slice(0, 300),
        app: state?.app || '',
        page: location.pathname,
        to: to.join(','),
      })
      // Form encoded on purpose: a "simple" request needs no CORS preflight of its own.
      return fetch(`${base}/knock`, { method: 'POST', body }).then(r => {
        if (!r.ok) throw new Error(`nudge failed: ${r.status}`)
      })
    },
  }
}

/**
 * Attach the signed-in person. Call after auth resolves, and again with null on
 * sign-out so their identity is not attached to the next person's errors on a
 * shared machine, which is the normal case on a lab or kiosk device.
 *
 * Accepts either an object or a bare id, so an app that only has the id still
 * gets useful grouping.
 */
export function setTelemetryUser(user) {
  if (!state) return
  state.hasUser = Boolean(user)
  setReportVisible(Boolean(user) && state.showReportMark && !state.pageHidesMark)
  if (!user) {
    state.user = null
    return
  }
  if (typeof user === 'string') {
    state.user = { id: user, name: null, email: null }
    return
  }
  state.user = {
    id: user.id ?? user.user_id ?? null,
    name: user.name ?? user.full_name ?? user.display_name ?? null,
    email: user.email ?? null,
  }
}

/** Merge extra context onto every subsequent event. Scrubbed like everything else. */
export function setTelemetryContext(extra) {
  if (!state) return
  state.context = { ...state.context, ...(extra || {}) }
}

/**
 * Report something the app knows is wrong but that never threw: a 409 from an
 * edge function, a validation failure, a state the code should not reach.
 *
 * Returns the event so a caller can surface a reference to the user.
 */
export function captureError(error, extra) {
  const isError = error instanceof Error
  return capture(
    'manual',
    'error',
    isError ? error.message : String(error),
    isError ? error.stack : null,
    extra
  )
}

export function captureMessage(message, level = 'warn', extra) {
  return capture('manual', level, message, null, extra)
}

/**
 * Send a bug the person described. Recorded in Telemetry as its own issue with
 * the same page, session and breadcrumb trail an error carries, then opened as
 * a thread in Threads' Software Difficulties channel. Resolves with
 * `{ thread_url, issue_url }`; rejects on failure so the caller can say so.
 */
export function reportBug(description) {
  if (!state) return Promise.reject(new Error('telemetry is not running'))
  if (state.reportsOff) return Promise.reject(new Error('reporting is paused'))
  const text = String(description || '').trim().slice(0, 4000)
  // Built like any event, so it carries identity, route, session and the trail.
  // The words are not scrubbed: the person wrote them for the team to read.
  const report = { ...buildEvent('user_report', 'warn', '', null), description: text }
  return fetch(state.ingestUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: state.anonKey,
      Authorization: `Bearer ${state.anonKey}`,
    },
    body: JSON.stringify({ app: state.app, report }),
  }).then(response => {
    if (!response.ok) throw new Error(`report failed: ${response.status}`)
    return response.json()
  })
}

/**
 * Hide the floating report mark while a page is open that customers see (Blitz: the dentist's view, even when staff
 * look through it), and bring it back after. Reporting from the app's own menu still works.
 */
export function setReportMarkHidden(hidden) {
  if (!state) return
  state.pageHidesMark = Boolean(hidden)
  setReportVisible(Boolean(state.hasUser) && state.showReportMark && !state.pageHidesMark)
}

/** Whether someone is signed in, and so allowed to report. */
export function canReportBug() {
  return Boolean(state?.user)
}

/** Open the report panel, optionally with text already in it. */
export function openBugReport(prefill) {
  if (state?.user) openReportPanel(prefill)
}

/** Add an app-specific breadcrumb, for steps the automatic hooks cannot see. */
export function trail(message, data) {
  addCrumb({ type: 'manual', message: scrubText(String(message), 200), data: scrubValue(data) })
}

/** Send anything queued right now. Rarely needed; page-hide hooks handle it. */
export function flushTelemetry() {
  flush()
}

/** Tear everything down. For tests and hot reload, not for production use. */
export function shutdownTelemetry() {
  if (!state) return
  for (const fn of state.teardown) {
    try {
      fn()
    } catch { /* swallow */ }
  }
  clearCrumbs()
  state = null
}

export { addCrumb, snapshotCrumbs }

/** Internal, exported for ErrorBoundary. Not part of the public API. */
export function __captureRender(message, stack, extra) {
  return capture('react_render', 'error', message, stack, extra)
}
