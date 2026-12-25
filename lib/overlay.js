// ── lib/overlay.js ───────────────────────────────────────────────────────────
//
// Einblendungen des Tools (Karten, Dialoge, Statusleiste) auf fremden Seiten.
//
// - Kein Callback am window: Antworten holt Node ueber ein JSHandle ab. Weder die Seite
//   noch ihre iframes koennen einen Dialog beantworten, Skript-Klicks zaehlen nicht.
// - Geschlossener Shadow DOM mit Constructable Stylesheet, Inhalt ueber DOM-Methoden:
//   unabhaengig von CSS, Content-Security-Policy und Trusted Types der Seite.
// - Nach Neuladen oder Navigation baut sich die Einblendung selbst wieder auf; wird das
//   Fenster geschlossen, endet das Warten mit AuditAborted.

import { redactText } from './redact.js';

export class AuditAborted extends Error {
  constructor() {
    super('Das Browserfenster wurde geschlossen.');
    this.name = 'AuditAborted';
  }
}

/** Einzeiliger, geschwaerzter Fehlertext fuer die Konsole; ein geschlossenes Fenster ist kein Programmfehler. */
export const errorText = (err) =>
  /has been closed/.test(err.message) ? new AuditAborted().message : redactText(err.message.split('\n')[0]);

const lostByNavigation = (err) => /context was destroyed|Cannot find context|navigat/i.test(err.message);
const lostByClosing = (err) => /has been closed|Target crashed/i.test(err.message);

const CSS = `
  * { box-sizing: border-box; }
  .panel {
    position: absolute; pointer-events: auto; background: #fff; color: #333; border-radius: 12px;
    padding: 20px 28px; width: 90%; max-width: 480px; cursor: grab; user-select: none;
    box-shadow: 0 8px 32px rgba(0,0,0,0.25), 0 0 0 1px rgba(0,0,0,0.08);
    font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  }
  .bottom .panel { bottom: 24px; left: 50%; transform: translateX(-50%); }
  .corner .panel { bottom: 24px; right: 24px; width: auto; min-width: 260px; max-width: 360px; padding: 20px 24px; }
  .modal { position: absolute; inset: 0; background: rgba(0,0,0,0.55); pointer-events: auto; }
  .modal .panel { top: 50%; left: 50%; transform: translate(-50%, -50%); padding: 32px 36px; max-width: 520px; }
  .panel.dragging { cursor: grabbing; }
  .title { font-size: 16px; font-weight: 700; color: #111; margin: 0 0 8px; }
  .title.warn { color: #b45309; }
  .msg { color: #555; margin: 0 0 14px; white-space: pre-line; }
  .code { font-family: "Cascadia Code", Consolas, monospace; font-size: 13px; background: #f5f5f5; color: #222;
    border: 1px solid #ddd; border-radius: 8px; padding: 14px 18px; margin: 0 0 16px; word-break: break-all; }
  .detail { font-size: 12px; color: #888; margin: 0 0 6px; word-break: break-word; }
  .note { font-size: 12px; border-radius: 6px; padding: 8px 12px; margin: 0 0 12px; background: #eff6ff; color: #1d4ed8; }
  .note.ok { background: #f0fdf4; color: #15803d; }
  .note.err { background: #fef2f2; color: #b91c1c; }
  .pulse { font-size: 13px; color: #6b7280; animation: pulse 1.5s ease-in-out infinite; }
  @keyframes pulse { 0%, 100% { opacity: 0.6; } 50% { opacity: 1; } }
  .actions { display: flex; flex-wrap: wrap; gap: 10px; margin: 12px 0 0; }
  .actions.stack { flex-direction: column; gap: 8px; }
  button { font: inherit; font-weight: 600; line-height: 1.4; text-align: center; cursor: pointer;
    padding: 10px 20px; border: 1px solid transparent; border-radius: 8px; background: #e5e7eb; color: #333; }
  button.primary { background: #2563eb; color: #fff; }
  button.success { background: #16a34a; color: #fff; }
  button.danger { background: #dc2626; color: #fff; }
  button.outline { background: #fff; color: #374151; border-color: #d1d5db; }
  button.phase { background: #f9fafb; color: #374151; border-color: #d1d5db; text-align: left; font-size: 12px; padding: 8px 10px; }
  button.phase.done { background: #dcfce7; border-color: #86efac; color: #166534; }
  button:hover:not(:disabled) { opacity: 0.85; }
  button:disabled { background: #9ca3af; color: #fff; cursor: default; }
  input, .panel select { display: block; width: 100%; padding: 12px 16px; margin: 0 0 16px; background: #fff; color: #222;
    border: 1px solid #d1d5db; border-radius: 8px; font: 14px "Cascadia Code", Consolas, monospace; }
  input:focus { outline: none; border-color: #2563eb; box-shadow: 0 0 0 3px rgba(37,99,235,0.15); }

  .bar { position: absolute; top: 0; left: 0; right: 0; display: flex; align-items: center; gap: 10px;
    padding: 8px 16px; background: linear-gradient(135deg, #450a0a 0%, #7f1d1d 50%, #991b1b 100%); color: #fecaca;
    border-bottom: 2px solid #ef4444; box-shadow: 0 2px 12px rgba(127,29,29,0.5); transition: opacity 0.15s ease;
    font: 13px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
  .bar.faded { opacity: 0.15; }
  .bar .grip, .bar .tools { pointer-events: auto; }
  .bar .grip { cursor: grab; user-select: none; padding: 0 4px; }
  .bar .spinner { width: 14px; height: 14px; flex-shrink: 0; border: 2px solid #991b1b; border-top-color: #ef4444;
    border-radius: 50%; animation: spin 0.8s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  .bar .name { font-weight: 700; color: #fca5a5; white-space: nowrap; }
  .bar .text { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .bar .stats { font-size: 11px; color: #fca5a5; white-space: nowrap; }
  .bar .tools { display: flex; align-items: center; gap: 6px; font-size: 11px; font-weight: 600; white-space: nowrap; }
  .bar button, .bar select { font: inherit; font-weight: 400; background: rgba(255,255,255,0.15); color: #fecaca;
    border: 1px solid rgba(255,255,255,0.3); border-radius: 4px; padding: 3px 10px; max-width: 180px; cursor: pointer; }
  .bar option { background: #1c1c1c; color: #fecaca; }
  .bar button:disabled { opacity: 0.4; cursor: not-allowed; }
  .through, .through * { pointer-events: none !important; }
`;

/**
 * Laeuft in der Seite. `tree` beschreibt den Inhalt als [tag, attribute, ...kinder]; Texte
 * bleiben Text. Ein Klick auf ein Element mit data-action ergibt { action, values }.
 */
function mount({ id, layout, tree, css }) {
  const host = document.createElement('div');
  host.id = id;
  const hostStyle = {
    all: 'initial', position: 'fixed', inset: '0', width: 'auto', height: 'auto', display: 'block',
    'z-index': '2147483647', 'pointer-events': 'none',
  };
  for (const [name, value] of Object.entries(hostStyle)) host.style.setProperty(name, value, 'important');

  const root = host.attachShadow({ mode: 'closed' });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  root.adoptedStyleSheets = [sheet];
  const frame = document.createElement('div');
  const box = document.createElement('div');
  frame.className = layout;
  box.className = layout === 'top' ? 'bar' : 'panel';
  frame.append(box);
  root.append(frame);

  const build = (node) => {
    if (typeof node === 'string') return document.createTextNode(node);
    const [tag, attributes, ...children] = node;
    const el = document.createElement(tag);
    for (const [name, value] of Object.entries(attributes)) {
      if (value !== false && value != null) el.setAttribute(name, value === true ? '' : value);
    }
    el.append(...children.map(build));
    return el;
  };
  const values = () => Object.fromEntries([...root.querySelectorAll('[name]')].map(el => [el.name, el.value]));
  const syncDisabled = () => {
    for (const el of root.querySelectorAll('[data-requires]')) el.disabled = !values()[el.dataset.requires];
  };
  const focusInput = () => root.querySelector('[autofocus]')?.focus();
  const render = (content) => {
    box.replaceChildren(...content.map(build));
    syncDisabled();
    focusInput();
  };

  const answers = [];
  let wake = null;
  const answer = (el) => {
    if (!el || el.disabled) return;
    answers.push({ action: el.dataset.action, values: values() });
    wake?.();
  };
  const next = () => new Promise((resolve) => {
    wake = () => { if (answers.length) { wake = null; resolve(answers.shift()); } };
    wake();
  });

  root.addEventListener('click', (e) => { if (e.isTrusted) answer(e.target.closest('[data-action]')); });
  root.addEventListener('keydown', (e) => {
    if (e.isTrusted && e.key === 'Enter' && e.target.tagName === 'INPUT') answer(root.querySelector('[data-default]'));
  });
  root.addEventListener('input', syncDisabled);
  // Menues und Tastenkuerzel der Seite sollen auf Eingaben in der Einblendung nicht reagieren.
  for (const type of ['click', 'pointerdown', 'mousedown', 'keydown', 'keypress', 'keyup', 'input', 'focusin']) {
    root.addEventListener(type, (e) => e.stopPropagation());
  }

  let drag = null;
  box.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button, input, select, a')) return;
    if (layout === 'top' && !e.target.closest('.grip')) return;
    const rect = box.getBoundingClientRect();
    Object.assign(box.style, {
      left: `${rect.left}px`, top: `${rect.top}px`, right: 'auto', bottom: 'auto', width: `${rect.width}px`, transform: 'none',
    });
    drag = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    box.classList.add('dragging');
    box.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  box.addEventListener('pointermove', (e) => {
    if (drag) Object.assign(box.style, { left: `${e.clientX - drag.x}px`, top: `${e.clientY - drag.y}px` });
  });
  for (const type of ['pointerup', 'pointercancel']) {
    box.addEventListener(type, () => { drag = null; box.classList.remove('dragging'); });
  }

  // Die Leiste laesst Klicks durch, bekommt also selbst kein :hover.
  const fade = (e) => {
    const r = box.getBoundingClientRect();
    const over = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    box.classList.toggle('faded', over && e.target !== host && !drag);
  };
  if (layout === 'top') window.addEventListener('mousemove', fade, true);

  render(tree);
  document.documentElement.append(host);
  // Top Layer: liegt auch ueber Bannern mit maximalem z-index.
  try { host.popover = 'manual'; host.showPopover(); } catch { /* z-index genuegt meist */ }
  focusInput();

  // Manche Seiten ersetzen ihr komplettes Dokument (Hydration, document.open). Dabei gehen auch
  // die Listener verloren, deshalb baut Node die Einblendung dann neu auf.
  const guard = setInterval(() => {
    if (host.isConnected) return;
    clearInterval(guard);
    answers.push({ removed: true });
    wake?.();
  }, 300);

  return {
    isShown: () => host.isConnected,
    next,
    render,
    clickThrough: (on) => { frame.classList.toggle('through', on); },
    close: () => { clearInterval(guard); window.removeEventListener('mousemove', fade, true); host.remove(); },
  };
}

/**
 * Zeigt eine Einblendung, bis close() gerufen wird.
 *
 * @param {import('playwright').Page} page
 * @param {object} options
 * @param {'modal'|'bottom'|'corner'|'top'} options.layout
 * @param {Array} options.tree - Inhalt, siehe mount()
 * @param {(answer: {action: string, values: object}, page) => void} [options.onAction]
 * @param {boolean} [options.allTabs] - in allen (auch spaeter geoeffneten) Tabs des Kontexts
 * @returns {{ ready: Promise, aborted: Promise<never>, update, clickThrough, close }}
 */
export function openOverlay(page, { layout, tree, onAction = () => {}, allTabs = false }) {
  const id = layout === 'top' ? '__audit-bar' : '__audit-card';
  const context = page.context();
  const tabs = new Map(); // page -> { handle, queue, onLoad, onClose }
  let closed = false;
  let abort;
  const aborted = new Promise((_, reject) => { abort = reject; });
  aborted.catch(() => {});

  async function listen(tab, handle) {
    try {
      for (;;) {
        const answer = await handle.evaluate(o => o.next());
        if (closed) return;
        if (answer.removed) return tabs.get(tab)?.onLoad();
        onAction(answer, tab);
      }
    } catch (err) {
      if (!closed && !lostByNavigation(err) && !lostByClosing(err)) abort(err);
    }
  }

  /** Haengt die Einblendung ein, falls das aktuelle Dokument sie noch nicht hat. */
  async function show(tab) {
    const state = tabs.get(tab);
    if (closed || !state) return;
    try {
      if (state.handle && await state.handle.evaluate(o => o.isShown()).catch(() => false)) return;
      state.handle = null;
      const handle = await tab.evaluateHandle(mount, { id, layout, tree, css: CSS });
      if (closed) return void await handle.evaluate(o => o.close());
      state.handle = handle;
      listen(tab, handle);
    } catch (err) {
      // Nach einer Navigation folgt domcontentloaded und damit der naechste Versuch.
      if (!closed && !lostByNavigation(err) && !lostByClosing(err)) abort(err);
    }
  }

  function drop(tab) {
    const state = tabs.get(tab);
    if (!state) return;
    tab.off('domcontentloaded', state.onLoad);
    tab.off('close', state.onClose);
    tab.off('crash', state.onClose);
    tabs.delete(tab);
  }

  function add(tab) {
    if (closed || tabs.has(tab) || tab.isClosed()) return null;
    const state = {
      handle: null,
      queue: Promise.resolve(),
      onLoad: () => { state.queue = state.queue.then(() => show(tab)); },
      onClose: () => { drop(tab); if (!tabs.size) abort(new AuditAborted()); },
    };
    tabs.set(tab, state);
    tab.on('domcontentloaded', state.onLoad);
    tab.on('close', state.onClose);
    tab.on('crash', state.onClose);
    state.onLoad();
    return state.queue;
  }

  if (allTabs) context.on('page', add);
  const ready = Promise.all((allTabs ? context.pages() : [page]).map(add));
  if (!tabs.size) abort(new AuditAborted());

  const inAllTabs = (fn, arg) => Promise.all([...tabs.values()].map(async (state) => {
    await state.queue;
    await state.handle?.evaluate(fn, arg).catch(() => {}); // Dokument weg: show() zeigt den neuen Stand
  }));

  return {
    ready,
    aborted,
    update: async (newTree) => {
      if (closed) return;
      tree = newTree;
      await inAllTabs((o, t) => o.render(t), newTree);
    },
    clickThrough: (on) => inAllTabs((o, v) => o.clickThrough(v), on),
    close: async () => {
      if (closed) return;
      closed = true;
      context.off('page', add);
      const removed = inAllTabs(o => o.close());
      for (const tab of [...tabs.keys()]) drop(tab);
      await removed;
    },
  };
}

/** Zeigt eine Einblendung und wartet auf die erste Antwort. @returns {{action, values, page}} */
export async function askOverlay(page, options) {
  let overlay;
  const answered = new Promise((resolve) => {
    overlay = openOverlay(page, { ...options, onAction: (answer, tab) => resolve({ ...answer, page: tab }) });
  });
  try {
    return await Promise.race([answered, overlay.aborted]);
  } finally {
    await overlay.close();
  }
}

/** Wertet fn in der Seite aus und faengt nach jeder Navigation neu an, bis ein Ergebnis da ist. */
export async function evaluateUntilDone(page, fn, arg) {
  for (;;) {
    try {
      return await page.evaluate(fn, arg);
    } catch (err) {
      if (page.isClosed()) throw new AuditAborted();
      if (!lostByNavigation(err)) throw err;
      await page.waitForLoadState('domcontentloaded');
    }
  }
}
