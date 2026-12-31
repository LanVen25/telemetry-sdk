// ─────────────────────────────────────────────────────────────────────────────
// breadcrumbs — the trail of what happened before the error
//
// A stack trace says where a program died. It almost never says why. The why is
// usually in the sequence: which route the user was on, which button they hit,
// which request came back 409 eight hundred milliseconds earlier. This module
// keeps the recent ones (per kind, see LANES), in memory, and attaches them to whatever error
// fires next.
//
// Design constraints that shaped it:
//
//   • Bounded and cheap. A fixed-size ring buffer with no allocation on
//     overwrite. Instrumentation sits on hot paths (every fetch, every click),
//     so anything that allocates or serialises per event is unacceptable.
//   • Never captures content. Clicks record what was clicked, not what it said,
//     except for controls (see labelFor). Network crumbs record method, path and
//     status, never request or response bodies.
//   • Nothing thrown from here can reach the app. Instrumentation that breaks
//     the app it observes is worse than no instrumentation, so every handler is
//     wrapped and every failure is swallowed.
//   • Reversible. install() returns an uninstall function that restores the
//     original fetch, XHR and console methods, so tests and hot reload do not
//     accumulate layers of wrappers.
// ─────────────────────────────────────────────────────────────────────────────

import { boundedBody, scrubBody, scrubQuery, scrubText, scrubUrl, scrubValue } from './scrub.js'

// One ring per lane rather than one for everything. With a single ring, an app
// that polls fills it with requests within seconds and the clicks and routes,
// which are what explain an error, are pushed out. Each lane keeps its own
// recent history, and the snapshot merges them back into time order. The total
// matches tel-ingest's array cap of 60, so nothing sent is cut server side.
const LANES = {
  network: 25, // fetch, xhr
  action: 20, // navigation, click, focus
  other: 15, // console, visibility, connectivity, manual
}
const laneOf = type =>
  type === 'fetch' || type === 'xhr'
    ? 'network'
    : type === 'navigation' || type === 'click' || type === 'focus'
      ? 'action'
      : 'other'

// Fixed-size rings. head is the next write position; count saturates at capacity.
const rings = Object.fromEntries(
  Object.entries(LANES).map(([lane, size]) => [lane, { size, items: new Array(size), head: 0, count: 0 }])
)

// Request timing and trace headers are owned by perf.js; this module only owns
// the patched fetch and XHR, so it exposes a hook instead of patching them twice.
let requestSink = null
let traceHeaderFor = null

/** Register what to tell about each finished request, and where to get a trace header. */
export function observeRequests(sink, headerFor) {
  requestSink = sink
  traceHeaderFor = headerFor
}

function tell(info) {
  try {
    if (requestSink) requestSink(info)
  } catch { /* swallow */ }
}

// ── What a request can tell us, read once it has finished ──────────────────────

/** The few response headers worth keeping: what it was, how big, and an id to quote to whoever runs the server. */
function responseInfo(get) {
  const info = {}
  const read = name => {
    try {
      return get(name)
    } catch {
      return null
    }
  }
  const type = read('content-type')
  if (type) info.ctype = String(type).split(';')[0].trim().slice(0, 60)
  const size = read('content-length')
  if (size && !Number.isNaN(Number(size))) info.size = Number(size)
  const id = read('x-request-id') || read('sb-request-id') || read('x-sb-request-id') || read('cf-ray')
  if (id) info.id = String(id).slice(0, 80)
  const retry = read('retry-after')
  if (retry) info.retry = String(retry).slice(0, 30)
  return info
}

/** A body as the timeline keeps it: parsed when it is JSON, else short text, secrets blanked, size capped. */
function bodyOf(text) {
  if (!text) return null
  const raw = String(text)
  if (raw.length > 20_000) return scrubText(raw.slice(0, 1500), 1500)
  try {
    return boundedBody(scrubBody(JSON.parse(raw)), 3000)
  } catch {
    return scrubText(raw, 1500)
  }
}

/** The response text, but never waiting longer than two seconds for it. */
async function readCopy(copy) {
  const text = await Promise.race([copy.text(), new Promise(resolve => setTimeout(() => resolve(null), 2000))])
  return text == null ? null : String(text).slice(0, 8000)
}

function withTraceHeader(input, init, value) {
  try {
    if (typeof Request !== 'undefined' && input instanceof Request) {
      const headers = new Headers(input.headers)
      headers.set('x-telemetry-trace', value)
      return [new Request(input, { headers }), init]
    }
    const headers = new Headers((init && init.headers) || undefined)
    headers.set('x-telemetry-trace', value)
    return [input, { ...(init || {}), headers }]
  } catch {
    return [input, init]
  }
}

/** Append a crumb and return it (null if it could not be stored). Never throws. */
export function addCrumb(crumb) {
  try {
    const r = rings[laneOf(crumb && crumb.type)]
    const item = { t: Date.now(), ...crumb }
    r.items[r.head] = item
    r.head = (r.head + 1) % r.size
    if (r.count < r.size) r.count++
    return item
  } catch {
    // A logging failure must never surface in the app.
    return null
  }
}

/** Oldest-first snapshot of the trail across every lane, with timestamps made relative. */
export function snapshotCrumbs() {
  try {
    const out = []
    for (const r of Object.values(rings)) {
      const start = r.count < r.size ? 0 : r.head
      for (let i = 0; i < r.count; i++) out.push(r.items[(start + i) % r.size])
    }
    out.sort((x, y) => x.t - y.t)

    // Relative offsets rather than absolute clocks. "-4.2s" is what you actually
    // read when triaging, and it keeps the payload small.
    const now = Date.now()
    return out.map(c => {
      const { t, ...rest } = c
      return { ago_ms: now - t, ...rest }
    })
  } catch {
    return []
  }
}

export function clearCrumbs() {
  for (const r of Object.values(rings)) {
    r.head = 0
    r.count = 0
    r.items.fill(undefined)
  }
}

// ── Element description ─────────────────────────────────────────────────────

/**
 * Text label for a clicked element, or null.
 *
 * Only controls contribute their text. A button reads "Approve" or "Send to
 * Cairo", which is exactly the breadcrumb you want. A table row reads the
 * patient's name, which is exactly the breadcrumb you must not have. Limiting
 * text capture to controls draws that line structurally rather than hoping a
 * regex catches every name.
 */
const CONTROL =
  'button, a[href], summary, label, select, [role="button"], [role="tab"], [role="menuitem"], [role="option"], [role="link"], [role="checkbox"], [role="switch"], [role="radio"], input[type="submit"], input[type="button"], input[type="reset"], input[type="checkbox"], input[type="radio"]'

/**
 * The control a click landed on. The target is usually a span or an icon inside
 * the real button, so it walks up to the nearest control. Apps here often make
 * a div clickable without a role, so a pointer cursor counts too, within a few
 * levels, but never inside a table: a clickable row's text is a customer.
 */
function controlFor(el) {
  try {
    const semantic = el.closest && el.closest(CONTROL)
    if (semantic) return { el: semantic, semantic: true }
    let n = el
    for (let i = 0; n && n.nodeType === 1 && i < 5; i++, n = n.parentElement) {
      if (n.closest('table, [data-private]')) return null
      if (getComputedStyle(n).cursor === 'pointer') return { el: n, semantic: false }
    }
  } catch { /* fall through */ }
  return null
}

/** What kind of thing it is, in words a person uses. */
function kindOf(el) {
  const tag = el.tagName.toLowerCase()
  const role = el.getAttribute('role')
  const type = (el.getAttribute('type') || '').toLowerCase()
  if (role === 'tab') return 'tab'
  if (role === 'menuitem') return 'menu item'
  if (role === 'option') return 'option'
  if (role === 'checkbox' || role === 'switch' || type === 'checkbox') return 'checkbox'
  if (role === 'radio' || type === 'radio') return 'choice'
  if (tag === 'a' || role === 'link') return 'link'
  if (tag === 'select') return 'dropdown'
  return 'button'
}

/**
 * Text label for a clicked control, or null.
 *
 * Only controls contribute their text. A button reads "Approve" or "Send to
 * Cairo", which is exactly the breadcrumb you want. A table row reads the
 * customer's name, which is exactly the breadcrumb you must not have. Limiting
 * text capture to controls draws that line structurally rather than hoping a
 * regex catches every name. The accessible name wins over visible text, since
 * an icon button's only words are its aria-label.
 */
function labelFor(el) {
  const text =
    (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || el.value || '')
      .trim()
      .replace(/\s+/g, ' ')
  if (!text) return null
  // Scrubbed anyway, as belt and braces against a control whose label is
  // generated from data.
  return scrubText(text.slice(0, 60), 60)
}

/** Where on screen: a named dialog, the sidebar, the header. Gives a click its context. */
function areaOf(el) {
  try {
    const dialog = el.closest('[role="dialog"], dialog, [aria-modal="true"]')
    if (dialog) {
      // A window about a person (it shows their avatar, or says so) is not named after them.
      if (dialog.closest('[data-private]') || dialog.querySelector('[data-private]')) return 'a pop up window'
      const named = dialog.getAttribute('aria-label') || (dialog.querySelector('h1, h2, h3') || {}).textContent
      return named ? `the ${scrubText(String(named).trim().slice(0, 40), 40)} window` : 'a pop up window'
    }
    if (el.closest('nav, aside, [role="navigation"]')) return 'the side menu'
    if (el.closest('header, [role="banner"]')) return 'the top bar'
    if (el.closest('footer')) return 'the footer'
  } catch { /* nothing */ }
  return null
}

/** A form field's name as a person reads it: its label, never its value. */
function fieldLabel(el) {
  try {
    const byFor = el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`)
    const text =
      el.getAttribute('aria-label') ||
      (byFor && byFor.textContent) ||
      (el.closest('label') && el.closest('label').textContent) ||
      el.getAttribute('placeholder') ||
      el.name ||
      el.id ||
      ''
    const clean = String(text).trim().replace(/\s+/g, ' ')
    return clean ? scrubText(clean.slice(0, 40), 40) : null
  } catch {
    return null
  }
}

function linkTarget(el, routeOf) {
  try {
    if (el.tagName.toLowerCase() !== 'a' || !el.href) return null
    const u = new URL(el.href, location.href)
    return u.origin === location.origin ? routeOf(u.pathname) : u.host
  } catch {
    return null
  }
}

/** Stable, content-free selector-ish description of an element. */
function describe(el) {
  try {
    if (!el || !el.tagName) return 'unknown'
    const parts = [el.tagName.toLowerCase()]
    if (el.id) parts.push(`#${el.id}`)

    const testId = el.getAttribute && (el.getAttribute('data-testid') || el.getAttribute('data-tel'))
    if (testId) parts.push(`[${testId}]`)

    if (el.className && typeof el.className === 'string') {
      const cls = el.className.trim().split(/\s+/).slice(0, 2).join('.')
      if (cls) parts.push(`.${cls}`)
    }
    return parts.join('')
  } catch {
    return 'unknown'
  }
}

// ── Instrumentation ─────────────────────────────────────────────────────────

/**
 * Install every listener and wrapper. Returns an uninstall function.
 *
 * `resolveRoute` is optional and app-supplied: it turns location.pathname into
 * the router's path PATTERN ('/cases/:id' rather than '/cases/8fa1...'). Route
 * patterns keep crumb cardinality low and keep record ids out of the payload.
 *
 * `contentFree` is for public websites: no button text, no query strings and no bodies.
 */
export function install({ resolveRoute, ownUrl, contentFree = false } = {}) {
  if (typeof window === 'undefined') return () => {}

  const teardown = []
  const routeOf = path => {
    try {
      return (resolveRoute && resolveRoute(path)) || path
    } catch {
      return path
    }
  }

  // The collector's own address: its requests are listed, but their bodies are
  // never kept (that would be the SDK recording what it sends about itself).
  const isOwn = url => Boolean(ownUrl) && String(url).startsWith(ownUrl)
  const here = () => routeOf(typeof location !== 'undefined' ? location.pathname : '')

  /** Everything about a finished request that is not its body. */
  function requestCrumb(type, method, url, status, started, get, extra) {
    const crumb = {
      type,
      method,
      url: scrubUrl(url),
      status,
      ms: Date.now() - started,
      s: started,
      route: here(),
      ...extra,
    }
    const query = contentFree ? '' : scrubQuery(url)
    if (query) crumb.query = query
    if (get) Object.assign(crumb, responseInfo(get))
    return crumb
  }

  // ── Navigation ──
  // history.pushState is patched rather than listened to because SPAs navigate
  // without firing any event; popstate alone would miss every in-app link.
  const origPush = history.pushState
  const origReplace = history.replaceState

  const onNav = (kind, url) => {
    addCrumb({
      type: 'navigation',
      kind,
      // Never the query string: a search box puts a patient's name in it.
      to: routeOf((typeof url === 'string' && url.split(/[?#]/)[0]) || location.pathname),
    })
  }

  history.pushState = function patchedPushState(...args) {
    const result = origPush.apply(this, args)
    try { onNav('push', args[2]) } catch { /* never break navigation */ }
    return result
  }
  history.replaceState = function patchedReplaceState(...args) {
    const result = origReplace.apply(this, args)
    try { onNav('replace', args[2]) } catch { /* never break navigation */ }
    return result
  }
  teardown.push(() => {
    history.pushState = origPush
    history.replaceState = origReplace
  })

  const onPopState = () => onNav('pop', location.pathname)
  window.addEventListener('popstate', onPopState)
  teardown.push(() => window.removeEventListener('popstate', onPopState))

  // ── Clicks ──
  // Capture phase, passive, so a crumb is recorded even when a handler further
  // down stops propagation or throws.
  const onClick = event => {
    try {
      const el = event.target
      if (!el || el.nodeType !== 1) return
      const control = controlFor(el)
      const at = control ? control.el : el
      addCrumb({
        type: 'click',
        target: describe(at),
        // data-private on, around or inside the control: an app's way to say this
        // text is a person (a customer row, an email address, a row led by their
        // avatar). Named by kind only.
        label: !contentFree && control && !at.closest('[data-private]') && !at.querySelector('[data-private]') ? labelFor(at) : null,
        what: control ? (control.semantic ? kindOf(at) : 'button') : null,
        area: contentFree ? null : areaOf(at),
        to: control ? linkTarget(at, routeOf) : null,
      })
    } catch { /* swallow */ }
  }
  window.addEventListener('click', onClick, { capture: true, passive: true })
  teardown.push(() => window.removeEventListener('click', onClick, { capture: true }))

  // ── Input focus ──
  // Which field they were in, never what they typed.
  const onFocus = event => {
    try {
      const el = event.target
      if (!el || !el.tagName) return
      const tag = el.tagName.toLowerCase()
      if (tag !== 'input' && tag !== 'textarea' && tag !== 'select') return
      addCrumb({ type: 'focus', target: describe(el), field: el.name || el.id || null, label: fieldLabel(el), area: contentFree ? null : areaOf(el) })
    } catch { /* swallow */ }
  }
  window.addEventListener('focusin', onFocus, { capture: true, passive: true })
  teardown.push(() => window.removeEventListener('focusin', onFocus, { capture: true }))

  // ── fetch ──
  if (typeof window.fetch === 'function') {
    const origFetch = window.fetch
    window.fetch = function patchedFetch(input, init) {
      const started = Date.now()
      const startedAt = typeof performance !== 'undefined' ? performance.now() : 0
      // Kept only so a failed edge function call can show what was sent. Strings
      // only: a file upload or a stream is never held on to.
      const sentBody = init && typeof init.body === 'string' ? init.body : null
      let method = 'GET'
      let url = ''
      try {
        method = (init && init.method) || (input && input.method) || 'GET'
        url = typeof input === 'string' ? input : (input && input.url) || String(input)
      } catch { /* fall through with defaults */ }

      let args = arguments
      try {
        const value = traceHeaderFor && traceHeaderFor(url)
        if (value) args = withTraceHeader(input, init, value)
      } catch { /* send it untouched */ }

      return origFetch.apply(this, args).then(
        response => {
          const verb = String(method).toUpperCase()
          const crumb = addCrumb(
            requestCrumb('fetch', verb, url, response.status, started, name => response.headers.get(name), {
              text: response.statusText || undefined,
            })
          )
          // A failed request keeps what it sent and what came back. Cloned before
          // the app reads the response, and read afterwards without holding anything up.
          if (crumb && !contentFree && response.status >= 400 && !isOwn(url)) {
            if (sentBody) crumb.sent = bodyOf(sentBody)
            try {
              readCopy(response.clone())
                .then(text => {
                  if (text) crumb.got = bodyOf(text)
                })
                .catch(() => {})
            } catch { /* a body that cannot be cloned is simply not kept */ }
          }
          // Cloned again only for a failing edge function call (reported as its own issue).
          let copy = null
          if (response.status >= 500 && /\/functions\/v1\//.test(String(url))) {
            try { copy = response.clone() } catch { /* leave null */ }
          }
          tell({ method: verb, url, status: response.status, startedAt, ms: Date.now() - started, body: sentBody, copy })
          return response
        },
        error => {
          const crumb = addCrumb(
            requestCrumb('fetch', String(method).toUpperCase(), url, 0, started, null, {
              error: scrubText(error && error.message ? error.message : 'network error', 200),
            })
          )
          if (crumb && !contentFree && sentBody && !isOwn(url)) crumb.sent = bodyOf(sentBody)
          tell({ method: String(method).toUpperCase(), url, status: 0, startedAt, ms: Date.now() - started })
          // Rethrow untouched. The wrapper observes; it must not alter the
          // rejection the caller sees.
          throw error
        }
      )
    }
    teardown.push(() => { window.fetch = origFetch })
  }

  // ── XMLHttpRequest ──
  // Supabase Storage uploads and a few older paths still use XHR, so fetch
  // instrumentation alone would leave gaps exactly where large operations fail.
  if (typeof XMLHttpRequest !== 'undefined') {
    const origOpen = XMLHttpRequest.prototype.open
    const origSend = XMLHttpRequest.prototype.send

    XMLHttpRequest.prototype.open = function patchedOpen(method, url, ...rest) {
      try {
        this.__tel = { method: String(method || 'GET').toUpperCase(), url: String(url || '') }
      } catch { /* swallow */ }
      return origOpen.call(this, method, url, ...rest)
    }

    XMLHttpRequest.prototype.send = function patchedSend(...args) {
      try {
        const meta = this.__tel
        if (meta) {
          meta.started = Date.now()
          const startedAt = typeof performance !== 'undefined' ? performance.now() : 0
          const value = traceHeaderFor && traceHeaderFor(meta.url)
          if (value) this.setRequestHeader('x-telemetry-trace', value)
          const sent = typeof args[0] === 'string' ? args[0] : null
          this.addEventListener('loadend', () => {
            tell({ method: meta.method, url: meta.url, status: this.status, startedAt, ms: Date.now() - meta.started })
            const crumb = addCrumb(
              requestCrumb('xhr', meta.method, meta.url, this.status, meta.started, name => this.getResponseHeader(name), {
                text: this.statusText || undefined,
              })
            )
            if (crumb && !contentFree && (this.status === 0 || this.status >= 400) && !isOwn(meta.url)) {
              if (sent) crumb.sent = bodyOf(sent)
              try {
                if (!this.responseType || this.responseType === 'text') crumb.got = bodyOf(String(this.responseText || '').slice(0, 8000))
              } catch { /* not readable */ }
            }
          })
        }
      } catch { /* swallow */ }
      return origSend.apply(this, args)
    }

    teardown.push(() => {
      XMLHttpRequest.prototype.open = origOpen
      XMLHttpRequest.prototype.send = origSend
    })
  }

  // ── console.error / console.warn ──
  // These four apps hold 510 console.error calls between them. Wrapping console
  // turns every one of those, written years before this system existed, into a
  // breadcrumb for free.
  const wrapped = ['error', 'warn']
  const origConsole = {}
  for (const level of wrapped) {
    if (typeof console[level] !== 'function') continue
    origConsole[level] = console[level]
    console[level] = function patchedConsole(...args) {
      try {
        const message = args
          .map(a => {
            if (typeof a === 'string') return a
            if (a instanceof Error) return `${a.name}: ${a.message}`
            try { return JSON.stringify(scrubValue(a)) } catch { return String(a) }
          })
          .join(' ')
        addCrumb({ type: 'console', level, message: scrubText(message, 300) })
      } catch { /* swallow */ }
      return origConsole[level].apply(console, args)
    }
  }
  teardown.push(() => {
    for (const level of wrapped) {
      if (origConsole[level]) console[level] = origConsole[level]
    }
  })

  // ── Visibility ──
  // A tab that was backgrounded for twenty minutes explains a great many
  // "impossible" stale-state bugs and expired-token failures.
  // Says how long they were away when they come back, and which page they left.
  let hiddenAt = 0
  let lastState = document.visibilityState
  const onVisibility = () => {
    const state = document.visibilityState
    // Browsers repeat the event; only a change of state is something that happened.
    if (state === lastState) return
    lastState = state
    if (state === 'hidden') {
      hiddenAt = Date.now()
      addCrumb({ type: 'visibility', state, route: here() })
    } else {
      const awayMs = hiddenAt ? Date.now() - hiddenAt : null
      hiddenAt = 0
      addCrumb({ type: 'visibility', state, awayMs, route: here() })
    }
  }
  document.addEventListener('visibilitychange', onVisibility)
  teardown.push(() => document.removeEventListener('visibilitychange', onVisibility))

  // ── Connectivity ──
  let offlineAt = 0
  const onOnline = () => {
    const offlineMs = offlineAt ? Date.now() - offlineAt : null
    offlineAt = 0
    addCrumb({ type: 'connectivity', state: 'online', offlineMs, route: here() })
  }
  const onOffline = () => {
    offlineAt = Date.now()
    addCrumb({ type: 'connectivity', state: 'offline', route: here() })
  }
  window.addEventListener('online', onOnline)
  window.addEventListener('offline', onOffline)
  teardown.push(() => {
    window.removeEventListener('online', onOnline)
    window.removeEventListener('offline', onOffline)
  })

  return function uninstall() {
    for (const fn of teardown) {
      try { fn() } catch { /* swallow */ }
    }
  }
}
