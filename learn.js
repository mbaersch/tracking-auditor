#!/usr/bin/env node

/**
 * learn.js – Accept-/Reject-Selektoren einer CMP einlernen
 *
 * Usage:
 *   node learn.js --url https://example.com [options]
 *
 * Optional:
 *   --cmp "<Name>"      Name fuer die Bibliothek (sonst wird er am Ende abgefragt)
 *   --two-step-reject   Ablehnen liegt erst auf der zweiten Ebene des Banners
 *   --library <datei>   Andere Bibliothek statt cmp-library.json
 *   --terminal          Eingaben im Terminal statt im Browser
 *
 * Oeffnet einen sichtbaren Browser und wartet auf den Klick auf Accept, dann auf Reject.
 * Jeder Selektor wird auf einer frisch geladenen Seite geprueft, bevor er gespeichert wird.
 * Buttons in iframes werden wie alle anderen angeklickt.
 * Buttons im Shadow DOM lassen sich nicht per Klick erfassen, dort wird der Selektor eingegeben.
 */

import { chromium } from './lib/playwright.js';
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import readline from 'readline';
import {
  showMessage, showClickPrompt, showSelectorResult,
  showTextInput, showConfirm, showCMPMatch, showCMPNameInput, showRejectChoice, showShadowDomHint, waitForClick,
} from './browser-ui.js';
import { cmpKey, findCMPKey, scanCMPs } from './lib/cmp.js';
import { waitForVisible, countMatches, surroundingIds } from './lib/frames.js';
import { openPage } from './lib/page-load.js';
import { errorText } from './lib/overlay.js';
import { redactText } from './lib/redact.js';

// ── CLI args ──────────────────────────────────────────────────────────────────

const args = process.argv.slice(2);
const get = (flag) => { const i = args.indexOf(flag); return i !== -1 ? args[i + 1] : null; };

const url = get('--url');
const cmpFlag = get('--cmp');
const twoStepReject = args.includes('--two-step-reject');
const useTerminal = args.includes('--terminal');
const libraryPath = get('--library')
  ? resolve(get('--library'))
  : resolve(dirname(fileURLToPath(import.meta.url)), 'cmp-library.json');

if (!url) {
  console.error('Usage: node learn.js --url <url> [--cmp "<CMP Name>"] [--two-step-reject] [--library <datei>] [--terminal]');
  process.exit(1);
}

// Name steht spaeter in Overlay und Report-Tabelle, siehe test/cmp-library.test.js
const VALID_NAME = /^[^<>"\r\n|]{1,60}$/;
const NAME_HINT = 'Der CMP-Name darf 1 bis 60 Zeichen lang sein, ohne < > " |';

// ── Eingaben: im Browser-Overlay oder im Terminal ─────────────────────────────

const browserUI = {
  click: (page, label, { allowNone }) =>
    showClickPrompt(page, label, { noneLabel: allowNone ? 'Keine Ablehnung möglich' : null }),
  confirmClick: async (page, result, label) => (await showSelectorResult(page, result, label)).confirmed,
  selector: async (page, label, { shadowDom, ...options } = {}) => {
    if (shadowDom) await showShadowDomHint(page, label);
    return showTextInput(page, `${label}-Selektor eingeben`, options);
  },
  rejectWay: showRejectChoice,
  message: (page, text) => showMessage(page, text, { title: 'CMP einlernen' }),
  confirm: showConfirm,
  useExisting: async (page, match) => (await showCMPMatch(page, match)).useExisting,
  nameAndPriority: showCMPNameInput,
};

/** Zeile von stdin; `signal` nimmt die Frage zurueck, wenn die Antwort anderswo gefallen ist. */
function prompt(question, { signal } = {}) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((ok, fail) => {
    rl.question(question, (answer) => { ok(answer.trim()); rl.close(); });
    rl.on('close', () => fail(new Error('Eingabe beendet.')));
    signal?.addEventListener('abort', () => { ok(null); rl.close(); });
  });
}
const yes = async (question) => /^(j|ja|y|yes)$/i.test(await prompt(`${question} [j/N] `));

const terminalUI = {
  async click(page, label, { allowNone }) {
    const answered = new AbortController();
    const hint = `(Reagiert nichts, liegt der Button im Shadow DOM: Enter druecken${allowNone ? '; bietet der Banner keine Ablehnung: "none"' : ''}) `;
    console.log(`\n→ Bitte den ${label}-Button im Browser klicken.`);
    try {
      return await Promise.race([
        waitForClick(page),
        prompt(`  ${hint}`, { signal: answered.signal }).then(line => (allowNone && /^none$/i.test(line ?? '') ? { none: true } : null)),
      ]);
    } finally {
      answered.abort();
    }
  },
  async confirmClick(_page, result) {
    console.log(`\n✓ Klick erfasst: ${result.selector}`);
    console.log(`  ${result.inFrame ? 'Im iframe | ' : ''}Tag: ${result.tag} | Text: ${result.text ?? '—'} | Klassen: ${result.classes ?? '—'} | Data-Attribute: ${result.allDataAttrs.join(', ') || '—'}`);
    return !/^n/i.test(await prompt('  Verwenden? [J/n] '));
  },
  async selector(page, label, { shadowDom, firstOnly = true } = {}) {
    if (shadowDom) console.log(`\n  Bitte den ${label}-Button in den DevTools suchen und seinen Selektor kopieren.`);
    for (;;) {
      const input = await prompt(`  ${label}-Selektor: `);
      if (!input) continue;
      const count = await countMatches(page, input).catch(() => 0);
      if (!count) { console.log('  ✗ Kein Element gefunden oder Selektor ungueltig.'); continue; }
      if (count === 1 || !firstOnly) return input;
      if (await yes(`  ⚠ ${count} Elemente gefunden, geklickt wird das erste. Trotzdem verwenden?`)) return input;
    }
  },
  async rejectWay() {
    const answer = await prompt('\n  Ist der Ablehnen-Button direkt sichtbar? (none = keine Ablehnung moeglich) [J/n/none] ');
    return /^none$/i.test(answer) ? 'none' : /^n/i.test(answer) ? 'two-step' : 'direct';
  },
  message: async (_page, text) => console.log(`\n  ${text}`),
  confirm: (_page, text) => yes(`\n  ${text}`),
  useExisting: (_page, match) => {
    console.log(`\n  Vorhandener Eintrag: ${match.name} (${match.key})\n    Accept: ${match.accept}\n    Reject: ${match.reject || '–'}`);
    return yes('  Diesen Eintrag verwenden?');
  },
  async nameAndPriority() {
    const name = await prompt('\nCMP-Name: ');
    return { name, priority: Number(await prompt('Priority (1 = sehr haeufig, 3 = normal, 9 = sehr selten) [3]: ')) || 3 };
  },
};

const ui = useTerminal ? terminalUI : browserUI;

// ── Selektoren lernen ─────────────────────────────────────────────────────────

let browser;

/** Fuehrt fn auf einer frisch geladenen Seite ohne Cookies aus, der Banner ist also wieder da. */
async function withFreshPage(fn) {
  const context = await browser.newContext({ viewport: null });
  try {
    const page = await context.newPage();
    const load = await openPage(page, url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    if (load.error) throw new Error(`${url} konnte nicht geladen werden: ${load.error}`);
    await page.waitForTimeout(1500);
    return await fn(page);
  } finally {
    await context.close();
  }
}

/** Sucht den Button wie der Audit: erster Treffer, auch in iframes, bei Bedarf nach Scrollen. */
async function findButton(page, selector) {
  const hit = await waitForVisible(page, selector, 4000);
  if (hit) return hit;
  await page.evaluate(() => window.scrollBy(0, 400));
  return waitForVisible(page, selector, 3000);
}

/** Oeffnet die zweite Ebene des Banners. */
const openLayer = (selector) => async (page) => {
  const hit = await findButton(page, selector);
  if (!hit) throw new Error(`Der Button fuer die zweite Ebene ist nicht sichtbar: ${selector}`);
  await hit.button.click({ timeout: 10000 });
  await page.waitForTimeout(2000);
};
const nothing = async () => {};

/** Selektor von Hand, auf einer frischen Seite. */
const enterSelector = (label, { prepare = nothing, shadowDom = false } = {}) => withFreshPage(async (page) => {
  await prepare(page);
  return { selector: await ui.selector(page, label, { shadowDom }), shadowDom };
});

/**
 * Lernt einen Button per Klick und prueft den Selektor nach dem Neuladen: IDs und Klassen,
 * die sich je Aufruf aendern, wuerden im Audit nichts treffen.
 * @returns {Promise<{selector: string, shadowDom: boolean} | {none: true}>}
 */
async function learnButton(label, { prepare = nothing, allowNone = false } = {}) {
  const clicked = await withFreshPage(async (page) => {
    await prepare(page);
    const result = await ui.click(page, label, { allowNone });
    if (result?.none) return result;
    if (!result?.interactive) return { shadowDom: true };
    if (!result.selector) {
      await ui.message(page, `Der ${label}-Button liegt in einem iframe, und jeder Selektor dafuer trifft auch etwas ausserhalb. Bitte einen eindeutigen Selektor eingeben.`);
      return {};
    }
    return await ui.confirmClick(page, result, label) ? { selector: result.selector } : {};
  });
  if (clicked.none) return clicked;
  if (!clicked.selector) return enterSelector(label, { prepare, shadowDom: !!clicked.shadowDom });

  return withFreshPage(async (page) => {
    await prepare(page);
    const { selector } = clicked;
    if (await findButton(page, selector)) return { selector, shadowDom: false };
    console.log(`  ⚠ ${selector} trifft nach dem Neuladen keinen sichtbaren Button`);
    await ui.message(page, `Der Selektor "${selector}" trifft nach dem Neuladen keinen sichtbaren Button. Er aendert sich vermutlich bei jedem Aufruf. Bitte einen stabilen Selektor eingeben.`);
    return { selector: await ui.selector(page, label), shadowDom: false };
  });
}

/** @returns {Promise<{reject: string|null, acceptOnly?: true, rejectSteps?: string[]}>} */
async function learnReject(accept) {
  const learn = accept.shadowDom ? (label, options) => enterSelector(label, { ...options, shadowDom: true }) : learnButton;
  const way = twoStepReject ? 'two-step' : accept.shadowDom ? await withFreshPage(ui.rejectWay) : 'direct';
  if (way === 'none') return { reject: null, acceptOnly: true };

  if (way === 'two-step') {
    const step1 = (await learn('SETTINGS/MORE (Step 1)')).selector;
    const step2 = (await learn('REJECT (Step 2)', { prepare: openLayer(step1) })).selector;
    // Derselbe Selektor wie Accept wuerde im Audit zustimmen statt abzulehnen.
    if (step2 !== accept.selector) return { reject: step2, rejectSteps: [step1, step2] };
  } else {
    const result = await learn('REJECT', { allowNone: true });
    if (result.none) return { reject: null, acceptOnly: true };
    if (result.selector !== accept.selector) return { reject: result.selector };
  }
  console.log('  ⚠ Reject-Selektor entspricht dem Accept-Selektor und wird nicht gespeichert (Audit fragt Reject dann manuell ab).');
  return { reject: null };
}

async function learnDetect(page, accept) {
  const [suggestion, ...others] = accept ? await surroundingIds(accept).catch(() => []) : [];
  if (suggestion) {
    const more = others.length ? `\nWeitere: ${others.join(', ')}` : '';
    if (await ui.confirm(page, `Detect-Selektor "${suggestion}" verwenden?${more}`)) return [suggestion];
  }
  const question = suggestion ? 'Eigenen Detect-Selektor eingeben?' : 'Kein Detect-Vorschlag gefunden. Manuell eingeben?';
  return await ui.confirm(page, question)
    ? [await ui.selector(page, 'Detect', { placeholder: suggestion || 'z.B. #cookie-banner', firstOnly: false })] : [];
}

async function askName(page) {
  for (;;) {
    const answer = await ui.nameAndPriority(page);
    if (VALID_NAME.test(answer.name) && cmpKey(answer.name)) return answer;
    await ui.message(page, NAME_HINT);
  }
}

// ── Main ──────────────────────────────────────────────────────────────────────

/** @returns {Promise<void>} endet ohne Speichern, wenn ein vorhandener Eintrag passt */
async function learn() {
  const library = existsSync(libraryPath) ? JSON.parse(readFileSync(libraryPath, 'utf-8')) : {};

  console.log('\n─ Accept ─');
  const accept = await learnButton('ACCEPT');
  if (accept.shadowDom) console.log('  → Shadow DOM: Selektoren werden eingegeben');
  console.log('\n─ Reject ─');
  const { reject, acceptOnly, rejectSteps } = await learnReject(accept);

  await withFreshPage(async (page) => {
    const acceptButton = await findButton(page, accept.selector);

    for (const match of await scanCMPs(page, library)) {
      console.log(`\n  Passender Eintrag: ${match.name} (${match.key})`);
      if (await ui.useExisting(page, match)) {
        console.log(`\n✓ "${match.name}" wird verwendet, die Bibliothek bleibt unveraendert.`);
        return;
      }
    }

    const detect = await learnDetect(page, acceptButton);
    const { name, priority } = cmpFlag ? { name: cmpFlag.trim() } : await askName(page);

    const known = findCMPKey(library, name);
    if (known && !await ui.confirm(page, `"${library[known].name}" existiert bereits in der Bibliothek. Ueberschreiben?`)) {
      console.log('\nAbgebrochen, die Bibliothek bleibt unveraendert.');
      return;
    }
    const key = known ?? cmpKey(name);
    // Angaben ohne Bezug zu den Selektoren (Quelle, Notiz) ueberleben das Neulernen.
    const previous = { ...library[key] };
    delete previous.acceptOnly;
    delete previous.rejectSteps;
    library[key] = {
      ...previous,
      name,
      accept: accept.selector,
      reject,
      ...(acceptOnly ? { acceptOnly } : {}),
      ...(rejectSteps ? { rejectSteps } : {}),
      detect,
      shadowDom: accept.shadowDom,
      priority: Math.max(1, Math.min(9, priority ?? previous.priority ?? 3)),
      learnedAt: new Date().toISOString(),
    };
    writeFileSync(libraryPath, JSON.stringify(library, null, 2) + '\n', 'utf-8');

    console.log(`\n✓ Gespeichert als "${key}":`);
    console.log(`  accept: ${accept.selector}`);
    console.log(`  reject: ${reject ?? (acceptOnly ? 'keine Ablehnung moeglich (acceptOnly)' : '– (manuell im Audit)')}`);
    if (rejectSteps) console.log(`  rejectSteps: ${rejectSteps.join(' → ')}`);
    console.log(`  detect: ${detect[0] ?? '– (weniger sicher: der Accept-Selektor allein entscheidet)'}`);
  });
}

(async () => {
  console.log(`\n═══════════════════════════════════════`);
  console.log(` CMP einlernen`);
  if (cmpFlag) console.log(` CMP  : ${cmpFlag}`);
  console.log(` URL  : ${redactText(url)}`);
  console.log(`═══════════════════════════════════════`);
  if (cmpFlag !== null && !(VALID_NAME.test(cmpFlag) && cmpKey(cmpFlag))) throw new Error(NAME_HINT);

  browser = await chromium.launch({ headless: false, args: ['--disable-blink-features=AutomationControlled'] });
  try {
    await learn();
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error(`\nFEHLER: Lernen abgebrochen: ${errorText(err)}`);
  process.exit(1);
});
