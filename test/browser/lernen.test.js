// CMP einlernen: gespeicherte Selektoren sind gueltig, eindeutig und ueberleben das Neuladen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { waitForClick } from '../../browser-ui.js';
import { starte } from './audit-lauf.js';
import { mitServer, mitBrowser } from './hilfen.js';

const library = JSON.parse(readFileSync(new URL('../../cmp-library.json', import.meta.url), 'utf-8'));

async function mitBibliothek(inhalt, fn) {
  const ordner = mkdtempSync(join(tmpdir(), 'cmp-'));
  const datei = join(ordner, 'bibliothek.json');
  writeFileSync(datei, JSON.stringify(inhalt));
  try { return await fn(datei, () => JSON.parse(readFileSync(datei, 'utf-8'))); } finally { rmSync(ordner, { recursive: true }); }
}

test('Alle Selektoren der Bibliothek sind gueltig', { timeout: 30_000 }, async () => {
  await mitBrowser(async (browser) => {
    const page = await browser.newPage();
    for (const [key, cmp] of Object.entries(library)) {
      for (const s of [cmp.accept, cmp.reject, ...(cmp.rejectSteps ?? []), ...cmp.detect].filter(Boolean)) {
        await assert.doesNotReject(page.locator(s).count(), `${key}: ${s}`);
      }
    }
  });
});

test('Klick-Erfassung liefert immer genau das geklickte Element', { timeout: 30_000 }, async () => {
  const seite = `
    <button id="cc:accept.all">A</button> <button id="1zwei">B</button>
    <button class="sm:px-4 btn w-1/2">C</button> <button data-action='sag "ja" \\ nein'>D</button>
    <div id="banner"><p><button class="btn">E</button></p><button class="btn">F</button></div>
    <section><button class="btn">G</button><button class="btn">H</button></section>
    <button id="doppelt">I</button><button id="doppelt">J</button><button><b>K</b></button><button>L</button>
    <div role="button">M</div>`;
  await mitBrowser(async (browser) => {
    const page = await browser.newPage();
    await page.setContent(seite);
    for (const text of 'ABCDEFGHIJKLM') {
      const erfasst = waitForClick(page);
      await page.waitForTimeout(50);
      await page.getByText(text, { exact: true }).click();
      const { selector, interactive } = await erfasst;
      assert.deepEqual(await page.locator(selector).allInnerTexts(), [text], selector);
      assert.equal(interactive, true, text);
    }
  });
});

test('learn.js: wechselnde ID wird abgelehnt, zweite Ebene und Angaben gespeichert', { timeout: 110_000 }, async () => {
  let aufruf = 0;
  const seite = (_req, res) => {
    aufruf++;
    res.writeHead(200, { 'content-type': 'text/html' }).end(`<div id="cmp:banner">
      <button id="ok-${aufruf}" data-rolle="ja" style="display:block">Ja</button>
      <button class="mehr" onclick="document.getElementById('ebene2').hidden = false">Mehr</button>
      <div id="ebene2" hidden><button class="nein">Nein</button></div></div>`);
  };
  await mitServer({ '/': seite }, (basis) => mitBibliothek({
    'test-cmp': { name: 'Test CMP', accept: '#alt', reject: null, acceptOnly: true, detect: [], priority: 7, source: 'quelle', note: 'notiz' },
  }, async (datei, lies) => {
    const { code, out } = await starte('learn.js', ['--url', `${basis}/`, '--cmp', 'Test CMP', '--two-step-reject', '--library', datei], [
      { warte: 'ACCEPT-Button' }, { seite: '[data-rolle]' }, { karte: 'Verwenden' },
      { warte: 'keinen sichtbaren Button' }, { karte: 'OK' }, { warte: 'ACCEPT-Selektor' }, { tippe: '[data-rolle="ja"]\n' }, { karte: 'Verwenden' },
      { warte: 'Step 1' }, { seite: '.mehr' }, { karte: 'Verwenden' },
      { warte: 'Step 2' }, { seite: '.nein' }, { karte: 'Verwenden' },
      { warte: 'Detect-Selektor' }, { karte: 'Ja' }, { warte: 'Ueberschreiben' }, { karte: 'Ja' },
    ]);
    assert.equal(code, 0, out);
    const { learnedAt, ...eintrag } = lies()['test-cmp'];
    assert.ok(learnedAt);
    assert.deepEqual(eintrag, {
      name: 'Test CMP', accept: '[data-rolle="ja"]', reject: '.nein', rejectSteps: ['.mehr', '.nein'],
      detect: ['#cmp\\:banner'], shadowDom: false, priority: 7, source: 'quelle', note: 'notiz',
    });
  }));
});
