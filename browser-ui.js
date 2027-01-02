/**
 * browser-ui.js – Dialoge, Karten und Statusleiste fuer audit.js, compare.js, learn.js
 * und flow-recorder.js. Technik dahinter: lib/overlay.js.
 *
 * Alle wartenden Funktionen ueberstehen Neuladen und Navigation und werfen AuditAborted,
 * wenn das Browserfenster geschlossen wird.
 */

import { openOverlay, askOverlay, evaluateUntilDone } from './lib/overlay.js';
import { visibleFrames, findVisible, waitForVisible, countMatches } from './lib/frames.js';

// ── Bausteine ────────────────────────────────────────────────────────────────

const div = (cls, ...children) => ['div', { class: cls }, ...children];
const strong = (text) => ['strong', {}, text];
const button = (action, label, cls = '', attributes = {}) =>
  ['button', { type: 'button', class: cls, 'data-action': action, ...attributes }, label];
const actions = (...buttons) => div('actions', ...buttons);

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Dialog mit abgedunkelter Seite, liefert die Aktion des geklickten Buttons. */
async function dialog(page, ...tree) {
  return (await askOverlay(page, { layout: 'modal', tree })).action;
}

// ── Dialoge ──────────────────────────────────────────────────────────────────

export async function showMessage(page, message, { title = 'Audit Tool' } = {}) {
  await dialog(page, div('title', `ℹ️ ${title}`), div('msg', message), actions(button('ok', 'OK', 'primary')));
}

export async function showConfirm(page, message) {
  return await dialog(page, div('title', '❓ Bestaetigung'), div('msg', message),
    actions(button('yes', 'Ja', 'primary'), button('no', 'Nein'))) === 'yes';
}

/**
 * Ask how the banner can be rejected.
 * @returns {Promise<'direct'|'two-step'|'none'>}
 */
export function showRejectChoice(page) {
  return dialog(page, div('title', '❓ Bestaetigung'), div('msg', 'Ist der Ablehnen-Button direkt sichtbar?'),
    actions(
      button('direct', 'Ja', 'primary'),
      button('two-step', 'Nein, erst nach Zwischenschritt'),
      button('none', 'Keine Ablehnung möglich'),
    ));
}

export async function showSelectorResult(page, result, label) {
  const details = [
    result.inFrame && 'Liegt in einem iframe',
    result.id && `ID: ${result.id}`,
    result.tag && `Tag: <${result.tag}>`,
    result.text && `Text: "${result.text}"`,
    result.classes && `Klassen: ${result.classes}`,
    result.allDataAttrs?.length && `Data-Attrs: ${result.allDataAttrs.join(', ')}`,
  ].filter(Boolean);
  const action = await dialog(page,
    div('title', `✅ ${label}-Selektor erkannt`),
    div('code', result.selector),
    ...details.map(d => div('detail', d)),
    actions(button('yes', 'Verwenden', 'success'), button('no', 'Manuell eingeben')));
  return { confirmed: action === 'yes' };
}

export async function showCMPMatch(page, match) {
  const action = await dialog(page,
    div('title', '🔍 CMP erkannt'),
    div('msg', 'Zu diesem Banner passt ein vorhandener Eintrag der Bibliothek:'),
    div('code', `${match.name} (${match.key})`),
    div('detail', `Accept: ${match.accept}`),
    div('detail', `Reject: ${match.reject || (match.acceptOnly ? 'keine Ablehnung möglich' : '–')}`),
    actions(button('use', 'Ja, verwenden', 'success'), button('new', 'Nein, neues CMP anlegen')));
  return { useExisting: action === 'use' };
}

/** Selektor eingeben; uebernommen wird er erst, wenn er auf der Seite ein Element trifft. */
export async function showTextInput(page, label, { placeholder = 'z.B. #btn-accept oder .my-class', firstOnly = true } = {}) {
  const tree = (value = '', note = null, valid = false) => [
    div('title', `✏️ ${label}`),
    div('msg', 'Selektor manuell eingeben (wird gegen die Seite validiert):'),
    ['input', { type: 'text', name: 'selector', value, placeholder, autofocus: true }],
    ...(note ? [div(`note ${valid ? 'ok' : 'err'}`, note)] : []),
    actions(
      button('check', 'Pruefen', 'primary', { 'data-default': !valid }),
      ...(valid ? [button('use', 'Verwenden', 'success', { 'data-default': true })] : []),
    ),
  ];

  let overlay;
  const entered = new Promise((resolve) => {
    overlay = openOverlay(page, {
      layout: 'modal',
      tree: tree(),
      onAction: async ({ action, values }) => {
        const selector = values.selector.trim();
        if (!selector) return overlay.update(tree('', 'Bitte Selektor eingeben'));
        let count = 0;
        let error = '';
        try { count = await countMatches(page, selector); } catch (err) { error = ` (${err.message.split('\n')[0]})`; }
        if (!count) return overlay.update(tree(selector, `Kein Element gefunden${error}`));
        if (action === 'use') return resolve(selector);
        return overlay.update(tree(selector, count > 1 && firstOnly
          ? `⚠ ${count} Elemente gefunden, geklickt wird das erste. Besser genauer eingrenzen.` : `${count} Element(e) gefunden`, true));
      },
    });
  });
  try {
    return await Promise.race([entered, overlay.aborted]);
  } finally {
    await overlay.close();
  }
}

const PRIORITIES = [
  ['1', '1 – Sehr haeufig'], ['2', '2'], ['3', '3 – Normal'], ['4', '4'], ['5', '5 – Selten'], ['7', '7'], ['9', '9 – Sehr selten'],
];

export async function showCMPNameInput(page) {
  const { values } = await askOverlay(page, {
    layout: 'modal',
    tree: [
      div('title', '📝 CMP speichern'),
      div('msg', 'Name:'),
      ['input', { type: 'text', name: 'cmp', placeholder: 'z.B. Complianz, Cookiebot, ...', autofocus: true }],
      div('msg', 'Priority (wie haeufig kommt dieses CMP vor?):'),
      ['select', { name: 'priority' }, ...PRIORITIES.map(([value, text]) => ['option', { value, selected: value === '3' }, text])],
      actions(button('save', 'Speichern', 'primary', { 'data-requires': 'cmp', 'data-default': true })),
    ],
  });
  return { name: values.cmp.trim(), priority: Number(values.priority) };
}

// ── Klick auf der Seite erfassen ─────────────────────────────────────────────

const STABLE_DATA_ATTRS = [
  'data-testid', 'data-id', 'data-action', 'data-key', 'data-name',
  'data-cy', 'data-qa', 'data-element', 'data-role', 'data-type',
];

/** Laeuft in der Seite: beschreibt das Element des naechsten echten Klicks. */
function describeNextClick(stableAttrs) {
  return new Promise((resolve) => {
    document.addEventListener('click', function handler(e) {
      const t = e.target;
      if (!e.isTrusted || t.closest?.('[id^="__audit"]')) return;
      document.removeEventListener('click', handler, true);

      const interactive = ['BUTTON', 'A', 'INPUT', 'SELECT'].includes(t.tagName) || t.getAttribute('role') === 'button';
      const el = interactive ? t : t.closest('button, a, [role="button"], input[type="button"], input[type="submit"]') || t;
      const quote = (value) => value.replace(/["\\]/g, '\\$&').replace(/\n/g, '\\a ');
      const attrs = [...el.attributes].filter(a => a.name.startsWith('data-')).map(a => ({ name: a.name, css: `[${a.name}="${quote(a.value)}"]` }));
      const stableDataAttr = attrs.find(a => stableAttrs.includes(a.name))?.css || null;
      const byId = (node) => `#${CSS.escape(node.id)}`;
      const classes = el.classList.length ? [...el.classList].map(c => `.${CSS.escape(c)}`).join('') : null;
      const tag = el.localName;
      const unique = (s) => document.querySelectorAll(s).length === 1;

      // Der Audit klickt den ersten Treffer, deshalb muss der Selektor eindeutig sein:
      // zuerst Merkmale des Buttons, dann mit umgebendem Container, zuletzt der Pfad.
      const own = [stableDataAttr, classes, classes && tag + classes, tag].filter(Boolean);
      const candidates = [el.id && byId(el), ...own.slice(0, -1)].filter(Boolean);
      const path = [];
      for (let node = el; node && node !== document.body; node = node.parentElement) {
        if (node !== el && node.id && unique(byId(node))) {
          candidates.push(...own.map(s => `${byId(node)} ${s}`), [byId(node), ...path].join(' > '));
        }
        const twins = [...(node.parentElement?.children ?? [])].filter(n => n.localName === node.localName);
        path.unshift(CSS.escape(node.localName) + (twins.length > 1 ? `:nth-of-type(${twins.indexOf(node) + 1})` : ''));
      }
      candidates.push(['body', ...path].join(' > '));
      const usable = candidates.filter(unique);
      resolve({
        selectors: usable.length ? usable : candidates.slice(-1),
        interactive: el.matches('button, a, input, select, [role="button"]'),
        id: el.id || null,
        stableDataAttr,
        allDataAttrs: attrs.map(a => a.css),
        classes: typeof el.className === 'string' ? el.className || null : null,
        tag,
        text: (el.innerText || '').trim().slice(0, 80) || null,
      });
    }, true);
  });
}

/**
 * Wartet auf den naechsten Klick im Dokument der Seite oder in einem iframe.
 * @returns {Promise<object>} Angaben zum Element. `selector` ist im Klick-Dokument eindeutig; bei
 *   einem iframe (`inFrame`) trifft er auch sonst nirgends, denn der Audit sucht im Hauptdokument
 *   zuerst. Gibt es keinen solchen Selektor, ist er null.
 */
export async function waitForClick(page) {
  let listen;
  const inFrame = new Promise((resolve) => {
    // Ein iframe kann jederzeit dazukommen oder neu laden, sein Dokument braucht dann einen neuen Listener.
    listen = (frame) => {
      if (frame === page.mainFrame()) return;
      frame.evaluate(describeNextClick, STABLE_DATA_ATTRS).then(result => resolve({ frame, result }), () => {});
    };
    page.on('frameattached', listen);
    page.on('framenavigated', listen);
    page.frames().forEach(listen);
  });
  try {
    const { frame, result } = await Promise.race([
      evaluateUntilDone(page, describeNextClick, STABLE_DATA_ATTRS).then(r => ({ result: r })),
      inFrame,
    ]);
    const { selectors, ...info } = result;
    if (!frame) return { ...info, selector: selectors[0], inFrame: false };
    const others = (await visibleFrames(page)).filter(f => f !== frame);
    for (const selector of selectors) {
      if (!await findVisible(page, selector, others)) return { ...info, selector, inFrame: true };
    }
    return { ...info, selector: null, inFrame: true };
  } finally {
    page.off('frameattached', listen);
    page.off('framenavigated', listen);
  }
}

/**
 * Floating prompt that captures the next click on the page.
 * @param {string|null} noneLabel  optional button for "there is no such button"
 * @returns {Promise<object>} element info, or { none: true }
 */
export async function showClickPrompt(page, label, { noneLabel = null } = {}) {
  let overlay;
  const none = new Promise((resolve) => {
    overlay = openOverlay(page, {
      layout: 'bottom',
      tree: [
        div('title', '🖱️ Klick erforderlich'),
        div('msg', 'Bitte klicke den ', strong(label), '-Button auf der Seite.'),
        div('pulse', 'Warte auf Klick...'),
        ...(noneLabel ? [actions(button('none', noneLabel, 'outline'))] : []),
      ],
      onAction: () => resolve({ none: true }),
    });
  });
  try {
    return await Promise.race([waitForClick(page), none, overlay.aborted]);
  } finally {
    await overlay.close();
  }
}

/** Hinweis fuer Shadow-DOM-CMPs: Die Seite bleibt bedienbar, um den Selektor in den DevTools zu suchen. */
export async function showShadowDomHint(page, label) {
  await askOverlay(page, {
    layout: 'bottom',
    tree: [
      div('title warn', '⚠️ Shadow DOM erkannt'),
      div('msg', 'Klick auf ', strong(label), ' konnte nicht erfasst werden.\n'
        + 'Bitte oeffne DevTools (F12), inspiziere den Button und kopiere den Selektor.\n'
        + 'Klicke "Bereit", wenn du den Selektor hast.'),
      actions(button('ready', 'Bereit', 'primary')),
    ],
  });
}

// ── Statusleiste ─────────────────────────────────────────────────────────────

const statusBars = new WeakMap(); // page -> { overlay, phase, detail, stats, tools, onTool }

const statusTree = ({ phase, detail, stats, tools }) => [
  ['div', { class: 'grip', title: 'Verschieben' }, '⠿'],
  div('spinner'),
  div('name', phase),
  div('text', detail),
  div('stats', stats),
  div('tools', ...tools),
];

async function openStatusBar(page, bar) {
  bar.overlay = openOverlay(page, { layout: 'top', tree: statusTree(bar), onAction: (answer) => bar.onTool(answer) });
  statusBars.set(page, bar);
  await bar.overlay.ready;
}

export async function updateStatusBar(page, phase, detail = '', stats = '') {
  const bar = statusBars.get(page);
  if (!bar) return;
  Object.assign(bar, { phase: phase || bar.phase, detail, stats });
  await bar.overlay.update(statusTree(bar));
}

export const showStatusBar = (page, phase, detail = '') =>
  openStatusBar(page, { phase, detail, stats: '', tools: [], onTool: () => {} });

/** Zeigt die Leiste ab jetzt in einem anderen Tab. */
export async function moveStatusBar(from, to) {
  const bar = statusBars.get(from);
  if (!bar) return;
  await bar.overlay.close();
  statusBars.delete(from);
  await openStatusBar(to, bar);
}

async function setTools(page, tools, onTool) {
  const bar = statusBars.get(page);
  Object.assign(bar, { tools, onTool });
  await bar.overlay.update(statusTree(bar));
  return bar.overlay;
}

/**
 * Automatischer Klick, dem die Leiste und ihre Buttons nicht im Weg stehen.
 * @param {object} button  Playwright-Locator
 */
export async function clickPage(page, button, { timeout }) {
  const overlay = statusBars.get(page)?.overlay;
  await overlay?.clickThrough(true);
  try {
    await button.click({ timeout });
  } finally {
    await overlay?.clickThrough(false);
  }
}

/** Wie clickPage, fuer einen Button des Consent-Banners: wartet auf ihn und findet ihn auch in iframes. */
export async function clickBanner(page, selector, { timeout }) {
  const hit = await waitForVisible(page, selector, timeout);
  if (!hit) throw new Error(`Kein sichtbarer Button fuer ${selector}`);
  await clickPage(page, hit.button, { timeout });
}

/**
 * Show a CMP dropdown + "Verwenden" + "Manueller Modus" in the status bar.
 * @param {import('playwright').Page} page
 * @param {{ key: string, name: string }[]} cmpEntries – alphabetically sorted
 * @returns {Promise<{ type: 'select', key: string } | { type: 'manual' }>}
 */
export async function enableCMPSelect(page, cmpEntries) {
  let answered;
  const answer = new Promise((resolve) => { answered = resolve; });
  const overlay = await setTools(page, [
    ['select', { name: 'cmp' },
      ['option', { value: '', disabled: true, selected: true }, '— CMP wählen —'],
      ...cmpEntries.map(e => ['option', { value: e.key }, e.name])],
    button('select', 'Verwenden', '', { 'data-requires': 'cmp' }),
    button('manual', 'Manueller Modus'),
  ], answered);
  const { action, values } = await Promise.race([answer, overlay.aborted]);
  await setTools(page, [], () => {});
  return action === 'select' ? { type: 'select', key: values.cmp } : { type: 'manual' };
}

/** Zeigt die erkannte CMP mit "Manuell übernehmen"; onOverride laeuft beim Klick darauf. */
export async function showCMPOverride(page, cmpName, onOverride) {
  const label = ['span', {}, `CMP: ${cmpName}`];
  await setTools(page, [label, button('override', 'Manuell übernehmen')], () => {
    onOverride();
    return setTools(page, [label, button('override', '✓ Manueller Modus', '', { disabled: true })], () => {});
  });
}

// ── Consent-Karte ────────────────────────────────────────────────────────────

/**
 * Bittet um die Consent-Entscheidung auf der Seite und deren Bestaetigung. Die Buttons werden
 * erst nach `enableAfter` frei: ms oder ein Promise.
 * @param {'ACCEPT'|'REJECT'} action
 * @returns {Promise<'done'|'none'>} 'none' = Banner bietet keine Ablehnung
 */
export async function showConsentCard(page, action, { title = null, enableAfter = 2000 } = {}) {
  const accept = action === 'ACCEPT';
  const tree = (enabled) => [
    div('title', title || (accept ? 'Consent: Akzeptieren' : 'Consent: Ablehnen')),
    div('msg', 'Bitte alle Cookies ', strong(accept ? 'akzeptieren' : 'ablehnen'), ', dann bestätigen:'),
    div('actions stack',
      button('done', !enabled ? 'Bitte warten...' : accept ? 'Cookies akzeptiert' : 'Cookies abgelehnt', 'primary', { disabled: !enabled }),
      ...(accept ? [] : [button('none', 'Keine Ablehnung möglich', 'outline', { disabled: !enabled })])),
  ];
  let overlay;
  const answered = new Promise((resolve) => {
    overlay = openOverlay(page, { layout: 'corner', tree: tree(false), onAction: (a) => resolve(a.action) });
  });
  try {
    await Promise.race([typeof enableAfter === 'number' ? wait(enableAfter) : enableAfter, overlay.aborted]);
    await overlay.update(tree(true));
    return await Promise.race([answered, overlay.aborted]);
  } finally {
    await overlay.close();
  }
}

// ── E-Commerce-Schritte ──────────────────────────────────────────────────────

const ECOM_STEP_INSTRUCTIONS = {
  'Kategorie-Seite': 'Navigiere zu einer Kategorie-/Listing-Seite und klicke dann "Schritt abschließen".',
  'Produkt-Seite': 'Navigiere zu einer Produktdetailseite (PDP) und klicke dann "Schritt abschließen".',
  'Warenkorb': 'Navigiere zum Warenkorb und klicke dann "Schritt abschließen".',
  'Checkout': 'Navigiere zum Checkout und klicke dann "Schritt abschließen".',
};

/**
 * Schritt-Karte in allen Tabs des Kontexts: Oeffnet sich z.B. die Produktseite in einem neuen
 * Tab, laesst sich der Schritt dort abschliessen.
 * @returns {Promise<{ action: 'next'|'done', page }>} page = Tab, in dem geklickt wurde
 */
export async function showEcomStepPrompt(page, stepName, stepNumber, totalSteps, { instruction, nextLabel } = {}) {
  return askOverlay(page, {
    layout: 'bottom',
    allTabs: true,
    tree: [
      div('title', `📦 Schritt ${stepNumber}/${totalSteps}: ${stepName}`),
      div('msg', instruction || ECOM_STEP_INSTRUCTIONS[stepName]),
      actions(button('next', nextLabel || 'Schritt abschließen', 'primary'), button('done', 'Audit abschließen')),
    ],
  });
}

/**
 * Wartet auf den Add-to-Cart-Klick des Nutzers.
 * @param {Promise} clicked - naechster Klick auf der Seite (collector.nextClick())
 * @returns {Promise<'click'|'done'>}
 */
export async function showEcomClickWait(page, clicked) {
  let overlay;
  const done = new Promise((resolve) => {
    overlay = openOverlay(page, {
      layout: 'bottom',
      tree: [
        div('title', '🖱️ Klick erforderlich'),
        div('msg', 'Dein nächster Klick auf der Seite wird als Add-to-Cart erfasst.'),
        div('pulse', 'Warte auf Klick...'),
        actions(button('done', 'Audit abschließen')),
      ],
      onAction: () => resolve('done'),
    });
  });
  try {
    return await Promise.race([clicked.then(() => 'click'), done, overlay.aborted]);
  } finally {
    await overlay.close();
  }
}

// ── Flow-Recorder ────────────────────────────────────────────────────────────

/**
 * Phasen-Karte des Flow-Recorders in allen Tabs; wartet auf "Aufnahme beenden".
 * @param {{ subtitle: string, phases: {id, label}[], onPhase: (id: string) => void }} options
 */
export function openPhaseCard(page, { subtitle, phases, onPhase }) {
  const reached = new Set();
  let current = 'start';
  const tree = () => [
    div('title', 'Flow-Recorder'),
    div('detail', subtitle),
    div('msg', 'Phase: ', strong(current)),
    div('actions stack',
      ...phases.map(p => button(p.id, p.label, `phase${reached.has(p.id) ? ' done' : ''}`)),
      button('__finish', 'Aufnahme beenden', 'danger')),
  ];
  let overlay;
  const finished = new Promise((resolve) => {
    overlay = openOverlay(page, {
      layout: 'corner',
      allTabs: true,
      tree: tree(),
      onAction: ({ action }) => {
        if (action === '__finish') return resolve();
        current = action;
        reached.add(action);
        onPhase(action);
        return overlay.update(tree());
      },
    });
  });
  return { finished: Promise.race([finished, overlay.aborted]).finally(() => overlay.close()) };
}
