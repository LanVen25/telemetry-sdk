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
/* A nudge is waiting: solid, accented, with a count. */
.mark.alert { opacity: 1; color: var(--accent); border-color: var(--accent); }
.count {
  position: absolute; top: -6px; right: -6px; min-width: 17px; height: 17px; padding: 0 4px; border-radius: 999px;
  background: var(--accent); color: var(--on-accent); font-size: 11px; font-weight: 600; line-height: 17px; text-align: center;
  transform: scale(0); transition: transform .3s cubic-bezier(.2,1.5,.4,1);
}
.alert .count { transform: scale(1); }
/* The dance: it hops, crawls sideways and wriggles, then settles. */
.mark.dance { animation: dance 2.4s cubic-bezier(.4,0,.2,1) 2, ring 1.2s ease-out 4; }
@keyframes dance {
  0% { transform: none }
  8% { transform: translateY(-16px) rotate(-16deg) }
  16% { transform: translateY(0) rotate(12deg) }
  26% { transform: translate(-12px,-9px) rotate(-12deg) }
  36% { transform: translate(-22px,0) rotate(14deg) }
  46% { transform: translate(-12px,-13px) rotate(-14deg) }
  58% { transform: translate(6px,0) rotate(10deg) }
  70% { transform: translate(0,-11px) rotate(-9deg) }
  82% { transform: translateY(0) rotate(6deg) }
  100% { transform: none }
}
@keyframes ring { 0% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--accent) 55%, transparent) } 100% { box-shadow: 0 0 0 16px transparent } }

/* Incoming nudges sit beside the mark, newest nearest it. */
.toasts { position: fixed; z-index: 2147483000; bottom: 12px; width: min(300px, calc(100vw - 80px)); display: flex; flex-direction: column; gap: 8px; pointer-events: none; }
.toast {
  pointer-events: auto; padding: 12px 14px; border-radius: 14px; background: var(--bg); color: var(--text);
  border: 1px solid var(--border); box-shadow: var(--shadow); font-size: 13px; line-height: 1.45;
  animation: toast-in .38s cubic-bezier(.2,1.2,.35,1) both; transform-origin: bottom right;
}
.toast.out { animation: toast-out .22s ease-in both; }
@keyframes toast-in { from { opacity: 0; transform: translateX(24px) scale(.94) } to { opacity: 1; transform: none } }
@keyframes toast-out { to { opacity: 0; transform: translateX(24px) scale(.94) } }
.toast b { font-weight: 600; }
.toast .why { margin: 2px 0 0; color: var(--text); overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; word-break: break-word; }
.toast .where { margin: 2px 0 0; font-size: 12px; color: var(--muted); }
.toast .acts { display: flex; justify-content: flex-end; gap: 6px; margin-top: 8px; }
.toast .btn { height: 28px; padding: 0 12px; font-size: 12px; }

/* One box for everything. Its sections open and close by animating their height, so Report, Nudge
   and the confirmation trade places smoothly and the edges never jump. */
.panel {
  position: fixed; z-index: 2147483000; bottom: 52px; width: 380px; max-height: calc(100vh - 96px); overflow-y: auto;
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
@media (max-width: 480px) {
  .panel { left: 12px !important; right: 12px !important; width: auto; }
}
.sec {
  display: grid; grid-template-rows: 0fr; opacity: 0; visibility: hidden; pointer-events: none;
  transition: grid-template-rows .34s cubic-bezier(.3,.9,.3,1), opacity .2s ease, visibility 0s linear .34s;
}
.sec > div { min-height: 0; overflow: hidden; padding: 3px; margin: -3px; }
.panel[data-view="report"] .sec-report, .panel[data-view="nudge"] .sec-nudge, .panel[data-view="done"] .sec-done,
.panel[data-view="report"] .sec-actions, .panel[data-view="nudge"] .sec-actions,
.panel[data-view="report"][data-staff] .sec-modes, .panel[data-view="nudge"][data-staff] .sec-modes {
  grid-template-rows: 1fr; opacity: 1; visibility: visible; pointer-events: auto;
  transition: grid-template-rows .34s cubic-bezier(.3,.9,.3,1), opacity .24s ease .08s, visibility 0s;
}
.head { display: flex; align-items: center; gap: 10px; margin: 0 0 14px; }
.logo { width: 28px; height: 28px; border-radius: 8px; flex: none; display: block; }
.titles { min-width: 0; }
.title { margin: 0; font-size: 15px; font-weight: 600; letter-spacing: -0.01em; }
.sub { margin: 0; font-size: 12px; color: var(--muted); }
.fade { transition: opacity .12s ease, transform .12s ease; }
.swapping .fade { opacity: 0; transform: translateY(3px); }
label, .lbl { display: block; font-size: 13px; font-weight: 500; margin: 0 0 6px; }
textarea, .search {
  display: block; width: 100%; padding: 10px 12px; font-size: 14px; line-height: 21px; border-radius: 12px;
  border: 1px solid var(--border); background: var(--field); color: var(--text);
}
/* Four lines tall. Longer text scrolls; the corner handle drags it taller. */
textarea { height: 106px; min-height: 106px; max-height: 260px; resize: vertical; }
.search { height: 36px; padding: 0 12px; margin: 0 0 8px; }
textarea:focus, .search:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px var(--ring); }
.note { font-size: 12px; color: var(--muted); margin: 8px 0 0; min-height: 18px; }
.note.error { color: var(--error); }
.types { display: flex; flex-wrap: wrap; gap: 5px; margin: 0 0 14px; }
.chip {
  height: 28px; padding: 0 10px; border-radius: 999px; cursor: pointer; font-size: 12.5px; white-space: nowrap;
  border: 1px solid var(--border); background: var(--soft); color: var(--text);
  transition: background .15s ease, border-color .15s ease, color .15s ease, transform .15s ease;
}
.chip:hover { background: var(--soft-hover); }
.chip:active { transform: scale(.96); }
.chip[aria-checked="true"] { background: var(--accent); border-color: transparent; color: var(--on-accent); }
.chip:focus-visible, .person:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
/* The people list: a fixed window that scrolls, so a long staff list never grows the box. */
.list { height: 136px; overflow-y: auto; margin: 0 0 14px; border: 1px solid var(--border); border-radius: 12px; background: var(--field); padding: 4px; }
.person {
  display: flex; align-items: center; gap: 10px; width: 100%; height: 44px; padding: 0 8px; border: 0; border-radius: 9px;
  background: transparent; color: var(--text); cursor: pointer; text-align: left; font-size: 13px;
  transition: background .12s ease;
}
.person:hover { background: var(--soft); }
.person[hidden] { display: none; }
.av {
  width: 28px; height: 28px; border-radius: 50%; flex: none; display: grid; place-items: center; font-size: 11px; font-weight: 600;
  background: var(--soft); color: var(--muted); transition: background .2s ease, color .2s ease;
}
.person.team .av { border-radius: 8px; }
.who { flex: 1; min-width: 0; }
.who b { display: block; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.who span { display: block; font-size: 11px; color: var(--muted); }
.tick {
  width: 18px; height: 18px; border-radius: 50%; flex: none; border: 1.5px solid var(--border); display: grid; place-items: center;
  color: transparent; transition: background .2s ease, border-color .2s ease, transform .25s cubic-bezier(.2,1.6,.4,1);
}
.tick svg { width: 11px; height: 11px; }
.person[aria-pressed="true"] .tick { background: var(--accent); border-color: var(--accent); color: var(--on-accent); transform: scale(1.1); }
.person[aria-pressed="true"] .av { background: var(--accent); color: var(--on-accent); }
.person[data-some] .tick { border-color: var(--accent); }
.empty { padding: 28px 12px; text-align: center; font-size: 13px; color: var(--muted); }
.row { display: flex; justify-content: flex-end; gap: 8px; margin-top: 14px; }
.btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 8px;
  height: 36px; padding: 0 18px; font-size: 14px; font-weight: 500; border-radius: 999px;
  cursor: pointer; text-decoration: none; border: 1px solid var(--border);
  background: var(--soft); color: var(--text); transition: background .15s ease, opacity .15s ease;
}
.btn:hover { background: var(--soft-hover); }
.btn.primary { background: var(--accent); color: var(--on-accent); border-color: transparent; }
.btn.primary:hover { background: var(--accent-hover); }
.btn:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.btn:disabled { opacity: .5; cursor: default; }
.btn .logo { width: 18px; height: 18px; border-radius: 5px; }
.done { margin: 0; }
.modes { display: flex; gap: 6px; margin: 0 0 14px; padding: 3px; border-radius: 999px; background: var(--soft); position: relative; }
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
.modes button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
@media print { .mark, .panel { display: none; } }
@media (prefers-reduced-motion: reduce) { * { transition: none !important; animation: none !important; } }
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
  const side = position === 'left' ? 'left' : 'right'

  const TICK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg>'
  const TYPES = ['Something broke', 'Looks wrong', 'Too slow', 'Other']
  const COPY = {
    report: { title: 'Report a problem', sub: 'Goes straight to the team in Threads', btn: 'Send' },
    nudge: { title: 'Nudge someone', sub: 'They see it in any app they have open', btn: 'Nudge' },
  }

  root.innerHTML = `
    <style>${STYLE} .mark, .panel, .toasts { ${side}: 12px; } .panel { transform-origin: bottom ${side}; }
      .toasts { ${side}: 56px; } .toast { transform-origin: bottom ${side}; }
      @keyframes toast-in { from { opacity: 0; transform: translateX(${side === 'right' ? 24 : -24}px) scale(.94) } to { opacity: 1; transform: none } }
      @keyframes toast-out { to { opacity: 0; transform: translateX(${side === 'right' ? 24 : -24}px) scale(.94) } }</style>
    <div class="toasts" aria-live="polite"></div>
    <button class="mark" type="button" aria-label="Report a problem" title="Report a problem"
      aria-expanded="false" aria-controls="panel" hidden>${ICON}<span class="count" aria-hidden="true"></span></button>
    <div class="panel" id="panel" role="dialog" aria-label="Report a problem" data-view="report">
      <div class="head">
        <img class="logo" src="${THREADS_LOGO}" alt="" />
        <div class="titles"><p class="title fade">${COPY.report.title}</p><p class="sub fade">${COPY.report.sub}</p></div>
      </div>
      <div class="sec sec-modes"><div>
        <div class="modes" data-mode="report" role="group" aria-label="What to send">
          <span class="pill"></span>
          <button type="button" data-mode="report" aria-pressed="true">Report</button>
          <button type="button" data-mode="nudge" aria-pressed="false">Nudge</button>
        </div>
      </div></div>
      <div class="sec sec-report"><div>
        <p class="lbl" id="kind">What kind of problem?</p>
        <div class="types" role="radiogroup" aria-labelledby="kind">
          ${TYPES.map((t, i) => `<button type="button" class="chip" role="radio" aria-checked="${i === 0}" data-type="${i}">${t}</button>`).join('')}
        </div>
        <label for="rtext">What went wrong?</label>
        <textarea id="rtext" maxlength="4000"></textarea>
        <p class="note">The page you are on and your recent steps are attached for the team.</p>
      </div></div>
      <div class="sec sec-nudge"><div>
        <label for="find">Who do you need?</label>
        <input class="search" id="find" type="search" placeholder="Search people or teams" autocomplete="off" />
        <div class="list" role="group" aria-label="People to nudge"></div>
        <label for="ntext">Why? Optional</label>
        <textarea id="ntext" maxlength="300"></textarea>
        <p class="note">Your name and this page are sent with it.</p>
      </div></div>
      <div class="sec sec-done"><div>
        <p class="done"></p>
        <div class="row"><span class="after"></span><button class="btn primary" type="button" data-close>Done</button></div>
      </div></div>
      <div class="sec sec-actions"><div>
        <div class="row">
          <button class="btn" type="button" data-cancel>Cancel</button>
          <button class="btn primary" type="button" data-send>Send</button>
        </div>
      </div></div>
    </div>
  `
  const mark = root.querySelector('.mark')
  const panel = root.querySelector('.panel')
  const toasts = root.querySelector('.toasts')
  const $ = sel => panel.querySelector(sel)
  const modes = $('.modes')
  const rtext = $('#rtext')
  const ntext = $('#ntext')
  const sendBtn = $('[data-send]')
  const list = $('.list')
  const find = $('#find')
  const doneBox = $('.done')
  const after = $('.after')

  let mode = 'report'
  let kind = 0
  const picked = new Set() // staff refs
  let busy = false

  // ── The words that change with the mode fade out, swap and fade back ──
  let swapTimer = 0
  const retitle = next => {
    panel.classList.add('swapping')
    clearTimeout(swapTimer)
    swapTimer = setTimeout(() => {
      $('.title').textContent = COPY[next].title
      $('.sub').textContent = COPY[next].sub
      panel.classList.remove('swapping')
    }, 120)
  }

  const view = next => { panel.dataset.view = next }
  const sync = () => {
    if (busy) return
    const n = picked.size
    sendBtn.disabled = mode === 'report' ? !rtext.value.trim() : n === 0
    sendBtn.textContent = mode === 'report' ? 'Send' : n > 1 ? `Nudge ${n} people` : 'Nudge'
  }
  const switchTo = next => {
    if (next === mode || busy) return
    mode = next
    modes.dataset.mode = next
    for (const b of modes.querySelectorAll('[data-mode]')) b.setAttribute('aria-pressed', String(b.dataset.mode === next))
    retitle(next)
    view(next)
    sync()
    setTimeout(() => (next === 'report' ? rtext : find).focus(), 60)
  }
  for (const b of modes.querySelectorAll('[data-mode]')) b.addEventListener('click', () => switchTo(b.dataset.mode))

  // ── Report ──
  for (const c of panel.querySelectorAll('[data-type]')) c.addEventListener('click', () => {
    kind = Number(c.dataset.type)
    for (const o of panel.querySelectorAll('[data-type]')) o.setAttribute('aria-checked', String(o === c))
  })
  rtext.addEventListener('input', sync)

  // ── Pick who to nudge: teams on top, then people. A team row selects all of its members. ──
  const initials = name => String(name).split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('')
  const members = (kind, v) => nudge.data.staff.filter(p => (kind === 'all' ? Boolean(p.team) : p[kind === 'team' ? 'team' : 'dept'] === v))
  const buildList = () => {
    const { staff, teams, depts } = nudge.data
    const group = (kind, label, v) => {
      const n = members(kind, v).length
      return `<button type="button" class="person team" data-kind="${kind}" data-group="${esc(v)}" data-q="${esc((label + ' ' + v).toLowerCase())}" aria-pressed="false">
        <span class="av">${esc(initials(v))}</span><span class="who"><b>${esc(v)}</b><span>${label} · ${n} ${n === 1 ? 'person' : 'people'}</span></span><span class="tick">${TICK}</span></button>`
    }
    if (!staff.length) {
      list.innerHTML = '<p class="empty">Nobody else is on the staff list yet.</p>'
      return
    }
    list.innerHTML = [
      ...(teams.length > 1 ? [group('all', 'Every team', teams.length === 2 ? 'Both teams' : 'All teams')] : []),
      ...teams.map(t => group('team', 'Team', t)),
      ...depts.map(d => group('dept', 'Department', d)),
      ...staff.map(p => `<button type="button" class="person" data-ref="${esc(p.ref)}" data-q="${esc((p.name + ' ' + p.team + ' ' + p.dept).toLowerCase())}" aria-pressed="false">
        <span class="av">${esc(initials(p.name))}</span><span class="who"><b>${esc(p.name)}</b>${p.team || p.dept ? `<span>${esc([p.team, p.dept].filter(Boolean).join(' · '))}</span>` : ''}</span><span class="tick">${TICK}</span></button>`),
    ].join('')
    paint()
  }
  const paint = () => {
    for (const el of list.querySelectorAll('.person')) {
      if (el.dataset.group) {
        const m = members(el.dataset.kind, el.dataset.group)
        const on = m.filter(p => picked.has(p.ref)).length
        el.setAttribute('aria-pressed', String(on === m.length && on > 0))
        if (on && on < m.length) el.setAttribute('data-some', ''); else el.removeAttribute('data-some')
      } else {
        el.setAttribute('aria-pressed', String(picked.has(el.dataset.ref)))
      }
    }
    sync()
  }
  list.addEventListener('click', e => {
    const el = e.target.closest('.person')
    if (!el) return
    if (el.dataset.group) {
      const m = members(el.dataset.kind, el.dataset.group)
      const all = m.every(p => picked.has(p.ref))
      for (const p of m) all ? picked.delete(p.ref) : picked.add(p.ref)
    } else if (picked.has(el.dataset.ref)) picked.delete(el.dataset.ref)
    else picked.add(el.dataset.ref)
    paint()
  })
  find.addEventListener('input', () => {
    const q = find.value.trim().toLowerCase()
    for (const el of list.querySelectorAll('.person')) el.hidden = Boolean(q) && !el.dataset.q.includes(q)
  })
  ntext.addEventListener('input', sync)

  // ── Send ──
  const fail = (box, msg) => {
    const note = box.querySelector('.note')
    note.textContent = msg
    note.classList.add('error')
    note.setAttribute('role', 'alert')
  }
  const clearErrors = () => {
    for (const n of panel.querySelectorAll('.note')) { n.classList.remove('error'); n.removeAttribute('role') }
    $('.sec-report .note').textContent = 'The page you are on and your recent steps are attached for the team.'
    $('.sec-nudge .note').textContent = 'Your name and this page are sent with it.'
  }
  const setBusy = on => {
    busy = on
    rtext.disabled = ntext.disabled = on
    sendBtn.disabled = on
    if (on) sendBtn.textContent = 'Sending'
    else sync()
  }
  sendBtn.addEventListener('click', () => {
    clearErrors()
    setBusy(true)
    if (mode === 'nudge') {
      const people = nudge.data.staff.filter(p => picked.has(p.ref))
      nudge.send(ntext.value.trim(), [...picked]).then(
        () => {
          const who = people.length === 1 ? people[0].name : `${people.length} people`
          showDone('Nudged', `${who} will see it wherever they are working.`, null)
        },
        () => { setBusy(false); fail($('.sec-nudge'), 'The nudge did not arrive. Try again.') }
      )
      return
    }
    send(`[${TYPES[kind]}] ${rtext.value.trim()}`).then(showSent, () => {
      setBusy(false)
      fail($('.sec-report'), 'That did not send. Check your connection and try again.')
    })
  })
  const showDone = (sub, text, link) => {
    $('.sub').textContent = sub
    doneBox.textContent = text
    after.replaceChildren()
    if (link) {
      const a = document.createElement('a')
      a.className = 'btn'
      a.href = link
      a.target = '_blank'
      a.rel = 'noopener noreferrer'
      a.innerHTML = `<img class="logo" src="${THREADS_LOGO}" alt="" />View on Threads`
      a.addEventListener('click', () => setTimeout(close, 0))
      after.appendChild(a)
    }
    view('done')
    setTimeout(() => $('[data-close]').focus(), 200)
  }
  const showSent = result => {
    // Only ever a Threads thread link: the URL comes back over the network, so it is checked before it is an href.
    const url = result && /^https:\/\/threads\.venneir\.com\/thread\/\d+$/.test(result.thread_url) ? result.thread_url : null
    showDone('Sent', `Thanks. The team has it${url ? ' and you can follow along in the thread' : ''}.`, url)
  }
  $('[data-close]').addEventListener('click', close)
  $('[data-cancel]').addEventListener('click', close)

  // ── Incoming nudges ──
  const MAX_TOASTS = 3
  const dismiss = (el, id) => {
    if (id) nudge.read(id)
    el.classList.add('out')
    setTimeout(() => el.remove(), 220)
  }
  const drawToasts = () => {
    const unread = nudge ? nudge.data.unread : []
    const shown = unread.slice(0, MAX_TOASTS).reverse() // newest nearest the mark
    const keep = new Set(shown.map(n => n.id))
    for (const el of [...toasts.children]) if (el.dataset.id && !keep.has(el.dataset.id) && !el.classList.contains('out')) {
      el.classList.add('out'); setTimeout(() => el.remove(), 220)
    }
    for (const n of shown) {
      if (toasts.querySelector(`[data-id="${CSS.escape(n.id)}"]`)) continue
      const el = document.createElement('div')
      el.className = 'toast'
      el.dataset.id = n.id
      el.innerHTML = `<b>${esc(n.name)}</b> needs you${n.reason ? `<p class="why">${esc(n.reason)}</p>` : ''}
        <p class="where">${esc([n.app, n.page].filter(Boolean).join(' · '))}</p>
        <div class="acts"><button class="btn primary" type="button">Got it</button></div>`
      el.querySelector('button').addEventListener('click', () => dismiss(el, n.id))
      toasts.appendChild(el)
    }
    const more = unread.length - MAX_TOASTS
    let tail = toasts.querySelector('.more')
    if (more > 0) {
      if (!tail) {
        tail = document.createElement('div')
        tail.className = 'toast more'
        tail.innerHTML = '<span></span><div class="acts"><button class="btn" type="button">Got them all</button></div>'
        tail.querySelector('button').addEventListener('click', () => nudge.read('all'))
        toasts.prepend(tail)
      }
      tail.firstChild.textContent = `${more} more waiting`
    } else if (tail) tail.remove()
    const n = unread.length
    mark.classList.toggle('alert', n > 0)
    mark.querySelector('.count').textContent = n > 9 ? '9+' : String(n || '')
  }
  const dance = () => {
    mark.classList.remove('dance')
    void mark.offsetWidth // restart the animation
    mark.classList.add('dance')
  }
  mark.addEventListener('animationend', e => { if (e.animationName === 'dance') mark.classList.remove('dance') })
  let reminder = 0
  const unsub = nudge
    ? nudge.subscribe((ev, data) => {
        const staff = Boolean(data.me)
        if (staff) panel.setAttribute('data-staff', ''); else { panel.removeAttribute('data-staff'); if (mode === 'nudge') switchTo('report') }
        buildList()
        drawToasts()
        if (ev.type === 'incoming' || (ev.type === 'state' && ev.fresh && ev.fresh.length)) dance()
        // A gentle reminder while something stays unread.
        clearInterval(reminder)
        if (data.unread.length) reminder = setInterval(() => { if (!document.hidden && nudge.data.unread.length) dance() }, 25_000)
      })
    : () => {}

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
    kind = 0
    busy = false
    picked.clear()
    clearErrors()
    modes.dataset.mode = 'report'
    for (const b of modes.querySelectorAll('[data-mode]')) b.setAttribute('aria-pressed', String(b.dataset.mode === 'report'))
    for (const o of panel.querySelectorAll('[data-type]')) o.setAttribute('aria-checked', String(o.dataset.type === '0'))
    $('.title').textContent = COPY.report.title
    $('.sub').textContent = COPY.report.sub
    rtext.value = prefill
    ntext.value = ''
    find.value = ''
    rtext.disabled = ntext.disabled = false
    for (const el of list.querySelectorAll('.person')) el.hidden = false
    paint()
    view('report')
    mark.setAttribute('aria-expanded', 'true')
    setTimeout(() => rtext.focus(), 60)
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
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !sendBtn.disabled) sendBtn.click()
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
    toasts.style.bottom = `${bottom}px`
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
      unsub()
      clearInterval(reminder)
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
