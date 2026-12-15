// ─────────────────────────────────────────────────────────────────────────────
// reportButton — the "Report a problem" control every app gets for free
//
// Plain DOM in a shadow root rather than a React component, for three reasons:
// it mounts from initTelemetry with no change to any app's tree, the app's own
// CSS (Tailwind preflight in Blitz, global resets elsewhere) cannot reach it, and
// it keeps working when React itself has fallen over.
//
// Deliberately quiet: a small translucent mark in a bottom corner that only
// becomes solid on hover or focus. It never sits on top of content in a way
// that matters, and an app that needs the corner can pass reportButton: false
// and call openBugReport() from its own menu instead.
// ─────────────────────────────────────────────────────────────────────────────

// Threads' look, because every report lands in Threads: Tailwind's stone
// neutrals, the teal accent, Inter, pill buttons. Light and dark are both
// spelled out, and the host carries data-theme so the app's own theme wins over
// the OS setting (see themeOf below).
const STYLE = `
:host { all: initial; }
:host {
  --bg: #ffffff; --field: #fafaf9; --border: #e7e5e4; --text: #1c1917; --muted: #78716c;
  --soft: #f5f5f4; --soft-hover: #e7e5e4; --accent: #0d9488; --accent-hover: #0f766e;
  --on-accent: #ffffff; --ring: #99f6e4; --error: #dc2626; --shadow: 0 12px 32px rgba(28,25,23,.14);
}
:host([data-theme="dark"]) {
  --bg: #1c1917; --field: #0c0a09; --border: #44403c; --text: #f5f5f4; --muted: #a8a29e;
  --soft: #292524; --soft-hover: #44403c; --accent: #14b8a6; --accent-hover: #2dd4bf;
  --on-accent: #0c0a09; --ring: #115e59; --error: #f87171; --shadow: 0 12px 32px rgba(0,0,0,.5);
}
* { box-sizing: border-box; font-family: Inter, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; }
.mark {
  position: fixed; z-index: 2147483000; bottom: 12px; width: 32px; height: 32px; border-radius: 50%;
  display: grid; place-items: center; cursor: pointer; padding: 0;
  border: 1px solid var(--border); background: var(--bg); color: var(--muted); opacity: .7;
  box-shadow: 0 1px 4px rgba(0,0,0,.16);
  transition: opacity .15s ease, color .15s ease;
}
.mark[hidden] { display: none; }
.mark:hover, .mark:focus-visible, .mark[aria-expanded="true"] { opacity: 1; color: var(--accent); }
.mark:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
/* Fixed size on purpose: Report, Nudge and the confirmation screens all share one box, so switching
   between them never moves the edges. The form fills it (the textarea takes the slack). */
.panel {
  position: fixed; z-index: 2147483000; bottom: 52px; width: 360px; height: min(404px, calc(100vh - 96px));
  display: flex; flex-direction: column;
  padding: 20px; border-radius: 16px; background: var(--bg); color: var(--text);
  border: 1px solid var(--border); box-shadow: var(--shadow);
  font-size: 14px; line-height: 1.5;
  opacity: 0; visibility: hidden; pointer-events: none; transform: translateY(10px) scale(.96);
  transition: opacity .16s ease, transform .2s cubic-bezier(.4,0,1,1), visibility 0s linear .2s;
}
.panel.open {
  opacity: 1; visibility: visible; pointer-events: auto; transform: none;
  transition: opacity .18s ease, transform .3s cubic-bezier(.2,1.25,.35,1), visibility 0s;
}
/* Phones: a full-width sheet rather than a floating card. */
@media (max-width: 480px) {
  .panel { left: 12px !important; right: 12px !important; width: auto; }
}
.head { display: flex; align-items: center; gap: 10px; margin: 0 0 14px; flex: none; }
.logo { width: 28px; height: 28px; border-radius: 8px; flex: none; display: block; }
.titles { min-width: 0; }
.title { margin: 0; font-size: 15px; font-weight: 600; letter-spacing: -0.01em; }
.sub { margin: 0; font-size: 12px; color: var(--muted); }
label { display: block; font-size: 13px; font-weight: 500; margin: 0 0 6px; flex: none; }
textarea {
  width: 100%; flex: 1; min-height: 0; resize: none; padding: 10px 12px;
  font-size: 14px; line-height: 1.5; border-radius: 12px;
  border: 1px solid var(--border); background: var(--field); color: var(--text);
}
textarea:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px var(--ring); }
.note { font-size: 12px; color: var(--muted); margin: 8px 0 12px; min-height: 36px; flex: none; }
.note.error { color: var(--error); }
.row { display: flex; justify-content: flex-end; gap: 8px; flex: none; }
.btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 8px;
  height: 36px; padding: 0 18px; font-size: 14px; font-weight: 500; border-radius: 999px;
  cursor: pointer; text-decoration: none; border: 1px solid var(--border);
  background: var(--soft); color: var(--text); transition: background .15s ease;
}
.btn:hover { background: var(--soft-hover); }
.btn.primary { background: var(--accent); color: var(--on-accent); border-color: transparent; }
.btn.primary:hover { background: var(--accent-hover); }
.btn:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.btn:disabled { opacity: .5; cursor: default; }
.btn .logo { width: 18px; height: 18px; border-radius: 5px; }
.done { margin: 0 0 16px; flex: 1; }
.modes { display: flex; gap: 6px; margin: 0 0 14px; padding: 3px; border-radius: 999px; background: var(--soft); flex: none; transition: opacity .2s ease; }
/* Reserved, not removed, so the box does not jump when the receiver answers. */
.modes[data-off] { opacity: 0; pointer-events: none; }
.modes { position: relative; }
/* The white pill slides under whichever side is chosen. */
.modes .pill {
  position: absolute; top: 3px; bottom: 3px; left: 3px; width: calc(50% - 6px); border-radius: 999px;
  background: var(--bg); box-shadow: 0 1px 3px rgba(0,0,0,.12);
  transition: transform .3s cubic-bezier(.2,1.2,.35,1);
}
.modes[data-mode="nudge"] .pill { transform: translateX(calc(100% + 6px)); }
.modes button {
  position: relative; z-index: 1; flex: 1; height: 30px; border: 0; border-radius: 999px; cursor: pointer;
  font-size: 13px; font-weight: 500; background: transparent; color: var(--muted); transition: color .2s ease;
}
.modes button[aria-pressed="true"] { color: var(--text); }
/* Words that change with the mode fade out, swap and fade back in, so the box never jumps. */
/* Who a nudge goes to. Collapsed in Report mode, so the box stays the same size and only the textarea gives way. */
.to {
  display: flex; flex-wrap: wrap; gap: 6px; overflow-y: auto; flex: none; max-height: 0; opacity: 0; margin: 0;
  transition: max-height .3s ease, opacity .2s ease, margin .3s ease;
}
.panel[data-mode="nudge"] .to { max-height: 84px; opacity: 1; margin: 0 0 12px; }
.chip {
  display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 12px; border-radius: 999px; cursor: pointer;
  font-size: 13px; border: 1px solid var(--border); background: var(--soft); color: var(--text);
  transition: background .15s ease, border-color .15s ease, color .15s ease;
}
.chip:hover { background: var(--soft-hover); }
.chip[aria-pressed="true"] { background: var(--accent); border-color: transparent; color: var(--on-accent); }
.chip:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.chip .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--border); flex: none; }
.chip .dot.on { background: var(--accent); }
.chip[aria-pressed="true"] .dot { background: var(--on-accent); opacity: .8; }
.chip .tag { font-size: 11px; opacity: .65; }
.fade { transition: opacity .12s ease, transform .12s ease; }
.swapping .fade { opacity: 0; transform: translateY(3px); }
.modes button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
@media print { .mark, .panel { display: none; } }
@media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
`

const THREADS_LOGO = 'https://threads.venneir.com/favicon/favicon-96x96.png'

/**
 * The app's theme, not the OS's. Apps here switch with a `dark` class or a
 * data-theme attribute on <html>. When neither says anything, the page's own
 * background decides, since an app that ignores the OS setting would otherwise
 * get a dark panel on a white page.
 */
function themeOf() {
  const html = document.documentElement
  const flag = (html.getAttribute('data-theme') || html.getAttribute('data-color-scheme') || '').toLowerCase()
  if (html.classList.contains('dark') || flag === 'dark') return 'dark'
  if (html.classList.contains('light') || flag === 'light') return 'light'
  for (const el of [document.body, html]) {
    const m = el && getComputedStyle(el).backgroundColor.match(/[\d.]+/g)
    if (m && (m.length < 4 || Number(m[3]) > 0.5)) {
      const [r, g, b] = m.map(Number)
      return 0.2126 * r + 0.7152 * g + 0.0722 * b < 128 ? 'dark' : 'light'
    }
  }
  // No background anywhere: the browser paints the canvas, which is dark only
  // when the page opted into a dark color-scheme.
  return /^\s*dark\s*$/.test(getComputedStyle(html).colorScheme || '') ? 'dark' : 'light'
}

const ICON =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m8 2 1.88 1.88"/><path d="M14.12 3.88 16 2"/><path d="M9 7.13v-1a3.003 3.003 0 1 1 6 0v1"/><path d="M12 20c-3.3 0-6-2.7-6-6v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3c0 3.3-2.7 6-6 6"/><path d="M12 20v-9"/><path d="M6.53 9C4.6 8.8 3 7.1 3 5"/><path d="M6 13H2"/><path d="M3 21c0-2.1 1.7-3.9 3.8-4"/><path d="M20.97 5c0 2.1-1.6 3.8-3.5 4"/><path d="M22 13h-4"/><path d="M17.2 17c2.1.1 3.8 1.9 3.8 4"/></svg>'

let api = null

const esc = v => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

/**
 * Mount the mark. `send(description)` resolves with `{ thread_url }` on
 * delivery and rejects on failure; the panel owns every state around it.
 */
export function mountReportButton(send, { position = 'right', nudge = null } = {}) {
  if (api || typeof document === 'undefined') return api

  const host = document.createElement('div')
  host.setAttribute('data-telemetry-report', '')
  const root = host.attachShadow({ mode: 'open' })
  const side = position === 'left' ? 'left: 12px;' : 'right: 12px;'

  root.innerHTML = `
    <style>${STYLE} .mark, .panel { ${side} } .panel { transform-origin: bottom ${position === 'left' ? 'left' : 'right'}; }</style>
    <button class="mark" type="button" aria-label="Report a problem" title="Report a problem"
      aria-expanded="false" aria-controls="panel" hidden>${ICON}</button>
    <div class="panel" id="panel" role="dialog" aria-label="Report a problem"></div>
  `
  const mark = root.querySelector('.mark')
  const panel = root.querySelector('.panel')

  const header = sub => `
    <div class="head">
      <img class="logo" src="${THREADS_LOGO}" alt="" />
      <div class="titles">
        <p class="title">Report a problem</p>
        <p class="sub">${sub}</p>
      </div>
    </div>`

  // Nudge is offered only once the receiver has answered a probe on this open.
  let nudgeReady = false
  let mode = 'report'
  let directory = { people: [], teams: [] }   // who can be nudged, from the relay
  let refreshPicker = null                    // set by the form that is on screen
  const audience = new Set()                  // 'p:<id>' and 't:<team>' the sender has picked

  const COPY = {
    report: { sub: 'Goes straight to the team in Threads', label: 'What went wrong?', max: 4000, btn: 'Send',
      note: 'The page you are on and your recent steps are attached for the team.' },
    nudge: { sub: 'Sends a nudge straight to the team', label: 'Why do you need them? Optional', max: 300, btn: 'Nudge',
      note: 'Your name and this page are sent with it.' },
  }
  const hasPicker = () => directory.people.length > 0
  const noteFor = m => (m === 'nudge' && hasPicker() && audience.size === 0 ? 'Pick at least one person or team.' : COPY[m].note)
  const chipsHtml = () => [
    ...directory.teams.map(t => `<button type="button" class="chip" data-to="t:${esc(t.name)}" aria-pressed="${audience.has('t:' + t.name)}"><span class="dot ${t.online ? 'on' : ''}"></span>${esc(t.name)}<span class="tag">team</span></button>`),
    ...directory.people.map(x => `<button type="button" class="chip" data-to="p:${x.id}" aria-pressed="${audience.has('p:' + x.id)}"><span class="dot ${x.online ? 'on' : ''}"></span>${esc(x.name)}</button>`),
  ].join('')

  const renderForm = (draft = '', error = '') => {
    const c = COPY[mode]
    panel.dataset.mode = mode
    panel.innerHTML = `
      ${header(c.sub).replace('class="sub"', 'class="sub fade"')}
      ${nudge ? `<div class="modes" data-mode="${mode}" role="group" aria-label="What to send" ${nudgeReady ? '' : 'data-off'}>
        <span class="pill"></span>
        <button type="button" data-mode="report" aria-pressed="${mode === 'report'}">Report</button>
        <button type="button" data-mode="nudge" aria-pressed="${mode === 'nudge'}">Nudge</button>
      </div>` : ''}
      ${nudge ? `<div class="to" role="group" aria-label="Send the nudge to">${chipsHtml()}</div>` : ''}
      <label class="fade" for="what">${c.label}</label>
      <textarea id="what" maxlength="${c.max}"></textarea>
      <p class="note fade ${error ? 'error' : ''}" role="${error ? 'alert' : 'note'}">${error || noteFor(mode)}</p>
      <div class="row">
        <button class="btn" type="button" data-cancel>Cancel</button>
        <button class="btn primary" type="button" data-send>${c.btn}</button>
      </div>
    `
    const text = panel.querySelector('textarea')
    const sendBtn = panel.querySelector('[data-send]')
    const modes = panel.querySelector('.modes')
    text.value = draft
    const sync = () => {
      sendBtn.disabled = mode === 'report' ? !text.value.trim() : hasPicker() && audience.size === 0
    }
    sync()
    text.addEventListener('input', sync)

    // Switch in place: the form, its text and its focus stay, only the words and the pill move.
    let swapTimer = 0
    const switchTo = next => {
      if (next === mode) return
      mode = next
      modes.dataset.mode = next
      panel.dataset.mode = next
      for (const b of modes.querySelectorAll('[data-mode]')) b.setAttribute('aria-pressed', String(b.dataset.mode === next))
      panel.classList.add('swapping')
      clearTimeout(swapTimer)
      swapTimer = setTimeout(() => {
        const n = COPY[next]
        panel.querySelector('.sub').textContent = n.sub
        panel.querySelector('label').textContent = n.label
        const note = panel.querySelector('.note')
        note.textContent = noteFor(next)
        note.classList.remove('error')
        note.setAttribute('role', 'note')
        text.maxLength = n.max
        sendBtn.textContent = n.btn
        sync()
        panel.classList.remove('swapping')
      }, 120)
      text.focus()
    }
    // One listener on the container: chips arrive later, when the relay has answered.
    const to = panel.querySelector('.to')
    const note = panel.querySelector('.note')
    if (to) to.addEventListener('click', e => {
      const b = e.target.closest('[data-to]')
      if (!b) return
      const k = b.dataset.to
      if (audience.has(k)) audience.delete(k); else audience.add(k)
      b.setAttribute('aria-pressed', String(audience.has(k)))
      if (!note.classList.contains('error')) note.textContent = noteFor(mode)
      sync()
    })
    refreshPicker = () => {
      if (to) to.innerHTML = chipsHtml()
      if (!note.classList.contains('error')) note.textContent = noteFor(mode)
      sync()
    }
    if (modes) for (const b of modes.querySelectorAll('[data-mode]')) b.addEventListener('click', () => switchTo(b.dataset.mode))

    panel.querySelector('[data-cancel]').addEventListener('click', close)
    sendBtn.addEventListener('click', () => {
      const description = text.value.trim()
      const isNudge = mode === 'nudge'
      sendBtn.disabled = true
      text.disabled = true
      sendBtn.textContent = 'Sending'
      if (isNudge) {
        nudge.send(description, [...audience]).then(renderNudged, () =>
          renderForm(description, 'The nudge did not arrive. Try again, or send a report instead.')
        )
        return
      }
      send(description).then(renderSent, () =>
        renderForm(description, 'That did not send. Check your connection and try again.')
      )
    })
    text.focus()
  }

  const renderNudged = () => {
    panel.innerHTML = `
      ${header('Nudged')}
      <p class="done">They know you are waiting.</p>
      <div class="row"><button class="btn primary" type="button" data-close>Done</button></div>
    `
    const done = panel.querySelector('[data-close]')
    done.addEventListener('click', close)
    done.focus()
  }

  const renderSent = result => {
    // Only ever a Threads thread link: the URL comes back over the network,
    // so it is checked before it becomes an href.
    const url = result && /^https:\/\/threads\.venneir\.com\/thread\/\d+$/.test(result.thread_url)
      ? result.thread_url
      : null
    panel.innerHTML = `
      ${header('Sent')}
      <p class="done">Thanks. The team has it${url ? ' and you can follow along in the thread' : ''}.</p>
      <div class="row">
        <button class="btn" type="button" data-close>Done</button>
        ${url ? `<a class="btn primary" href="${url}" target="_blank" rel="noopener noreferrer" data-view>
          <img class="logo" src="${THREADS_LOGO}" alt="" />View on Threads</a>` : ''}
      </div>
    `
    panel.querySelector('[data-close]').addEventListener('click', close)
    const view = panel.querySelector('[data-view]')
    if (view) view.addEventListener('click', () => setTimeout(close, 0))
    ;(view || panel.querySelector('[data-close]')).focus()
  }

  const applyTheme = () => host.setAttribute('data-theme', themeOf())
  applyTheme()
  const themeWatch = new MutationObserver(applyTheme)
  themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme', 'data-color-scheme'] })
  // Apps that follow the OS repaint when it changes; follow them.
  const media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null
  media?.addEventListener?.('change', () => requestAnimationFrame(applyTheme))

  function open(prefill = '') {
    applyTheme()
    // Opened first: a hidden textarea cannot take focus.
    panel.classList.add('open')
    mode = 'report'
    nudgeReady = false
    audience.clear()
    directory = { people: [], teams: [] }
    renderForm(prefill)
    mark.setAttribute('aria-expanded', 'true')
    // Ask the receiver before offering it. A late answer only reveals the switch,
    // and never rebuilds a form someone has started typing in.
    if (nudge) {
      nudge.probe().then(found => {
        if (!found || !panel.classList.contains('open')) return
        nudgeReady = true
        directory = { people: found.people || [], teams: found.teams || [] }
        if (refreshPicker) refreshPicker()
        const modes = panel.querySelector('.modes')
        if (modes) modes.removeAttribute('data-off')
      })
    }
  }
  function close() {
    panel.classList.remove('open')
    mark.setAttribute('aria-expanded', 'false')
  }

  mark.addEventListener('click', () => (panel.classList.contains('open') ? close() : open()))
  // ── Keys belong to the panel ──
  // An app's keyboard shortcuts must never fire while someone types a report.
  // Apps tell "typing" from e.target, but a shadow root retargets that to the
  // host div, so to them every key in here looks like a stray shortcut. This
  // listener is registered in the capture phase on window during init, ahead
  // of any app listener, and swallows every key that starts inside the panel.
  // Swallowing propagation does not stop typing, which is the default action;
  // the panel's own two keys are handled here instead.
  const onKey = e => {
    if (!e.composedPath().includes(host)) return
    e.stopImmediatePropagation()
    if (e.type !== 'keydown') return
    if (e.key === 'Escape') { close(); mark.focus(); return }
    const send = root.querySelector('[data-send]')
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && send && !send.disabled) send.click()
  }
  for (const type of ['keydown', 'keyup', 'keypress']) window.addEventListener(type, onKey, true)

  // ── Never sit on top of the app ──
  // Anything pinned near the bottom under the mark's corner (a mobile tab bar,
  // a sticky footer, a composer) pushes the mark up to sit just above it. This
  // covers position: fixed bars and app shells that pin a bar with flex layout
  // alike. Scrolling content does not count: a list row passing underneath is
  // not something to dodge, and dodging it would make the mark jump around.
  const GAP = 8
  const inScroller = el => {
    for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) {
      const oy = getComputedStyle(n).overflowY
      if ((oy === 'auto' || oy === 'scroll') && n.scrollHeight > n.clientHeight) return true
    }
    return false
  }
  const place = () => {
    if (mark.hidden) return
    const vh = window.innerHeight
    const x = position === 'left' ? 28 : window.innerWidth - 28
    let top = vh
    for (const y of [vh - 4, vh - 28, vh - 56, vh - 96]) {
      for (const el of document.elementsFromPoint(x, y)) {
        if (el === host || el === document.body || el === document.documentElement) continue
        const r = el.getBoundingClientRect()
        if (r.height > vh * 0.4 || r.top < vh * 0.5 || inScroller(el)) continue
        top = Math.min(top, r.top)
      }
    }
    const bottom = top < vh ? vh - top + GAP : 12
    mark.style.bottom = `${bottom}px`
    panel.style.bottom = `${bottom + 44}px`
  }
  let queued = false
  const schedule = () => {
    if (queued) return
    queued = true
    requestAnimationFrame(() => { queued = false; place() })
  }
  const observer = new MutationObserver(schedule)
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'] })
  window.addEventListener('resize', schedule)

  document.body.appendChild(host)
  api = {
    open,
    close,
    // Shown only to a signed-in person. A sign-in page has nobody to reply to,
    // and the mark should never be the first thing a visitor sees.
    setVisible: visible => {
      mark.hidden = !visible
      if (visible) schedule()
      else close()
    },
    remove: () => {
      observer.disconnect()
      themeWatch.disconnect()
      for (const type of ['keydown', 'keyup', 'keypress']) window.removeEventListener(type, onKey, true)
      window.removeEventListener('resize', schedule)
      host.remove()
      api = null
    },
  }
  return api
}

/** Open the panel from anywhere, e.g. an app's own menu item. */
export function setReportVisible(visible) {
  if (api) api.setVisible(visible)
}

export function openReportPanel(prefill) {
  if (api) api.open(prefill)
}
