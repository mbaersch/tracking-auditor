// Einblendungen auf fremden Seiten: strenge CSP, Neuladen, geschlossene Fenster, Banner am
// oberen Rand und Seiten, die versuchen, Dialoge selbst zu beantworten.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  showConfirm, showTextInput, showConsentCard, showStatusBar, showCMPOverride, clickPage, enableCMPSelect,
  showClickPrompt, showEcomStepPrompt, showEcomClickWait,
} from '../../browser-ui.js';
import { AuditAborted } from '../../lib/overlay.js';
import { createCollector } from '../../lib/collector.js';
import { klickeKarte, kartenText } from './bediener.js';
import { mitServer, mitBrowser } from './hilfen.js';

/** Antwort eines Dialogs oder 'offen', wenn er nach ms noch wartet. */
const nach = (promise, ms) => Promise.race([promise, new Promise(ok => setTimeout(ok, ms, 'offen'))]);

const mitSeite = (seiten, fn) => mitServer(seiten, (basis) => mitBrowser(async (browser) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(basis);
  return fn(page, context, basis);
}));

test('Dialoge funktionieren unter strenger CSP mit Trusted Types', { timeout: 30_000 }, async () => {
  await mitSeite({
    '/': (_req, res) => res.writeHead(200, {
      'content-type': 'text/html',
      'content-security-policy': "default-src 'none'; require-trusted-types-for 'script'; trusted-types 'none'",
    }).end('<button id="ja">Ja</button>'),
  }, async (page) => {
    const antwort = showConfirm(page, 'Verwenden?');
    await klickeKarte(page, 'Ja');
    assert.equal(await antwort, true);

    const selektor = showTextInput(page, 'Selektor');
    await page.waitForTimeout(300);
    await page.keyboard.type('#falsch');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(300);
    assert.match(await kartenText(page), /Kein Element gefunden/);
    await page.keyboard.press('Control+A');
    await page.keyboard.type('#ja');
    await page.keyboard.press('Enter');
    await klickeKarte(page, 'Verwenden');
    assert.equal(await selektor, '#ja');
  });
});

test('Weder Seite noch iframe koennen einen Dialog beantworten', { timeout: 30_000 }, async () => {
  await mitSeite({ '/': '<iframe src="/frame"></iframe>', '/frame': 'x' }, async (page) => {
    const antwort = showConfirm(page, 'Ueberschreiben?');
    await page.waitForTimeout(300);
    for (const frame of page.frames()) {
      assert.deepEqual(await frame.evaluate(() => Object.keys(window).filter(k => /audit|compare|flow/i.test(k))), []);
    }
    await page.evaluate(() => {
      const host = document.getElementById('__audit-card');
      if (host.shadowRoot) throw new Error('Shadow Root ist offen');
      host.click();
      host.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
    });
    assert.equal(await nach(antwort, 500), 'offen');
    await klickeKarte(page, 'Nein');
    assert.equal(await antwort, false);
  });
});

test('Karte uebersteht Neuladen und ersetztes Dokument, geschlossenes Fenster bricht ab', { timeout: 30_000 }, async () => {
  await mitSeite({ '/': '<h1>Seite</h1>' }, async (page) => {
    const antwort = showConsentCard(page, 'REJECT', { enableAfter: 0 });
    await page.reload();
    await page.evaluate(() => { document.open(); document.write('<h1>neu</h1>'); document.close(); });
    await page.waitForTimeout(700);
    await klickeKarte(page, 'Keine Ablehnung möglich');
    assert.equal(await antwort, 'none');
    assert.equal(await kartenText(page), '');

    const abbruch = assert.rejects(showConsentCard(page, 'ACCEPT', { enableAfter: 0 }), AuditAborted);
    await page.waitForTimeout(200);
    await page.close();
    await abbruch;
  });
});

test('Statusleiste verdeckt kein Banner am oberen Rand', { timeout: 30_000 }, async () => {
  const banner = '<div style="position:fixed;top:0;left:0;right:0;z-index:2147483647">'
    + '<button id="links" onclick="this.dataset.ok=1" style="margin-left:200px">A</button>'
    + '<button id="rechts" onclick="this.dataset.ok=1" style="position:absolute;right:20px;top:5px;width:200px;height:25px">B</button></div>';
  await mitSeite({ '/': banner }, async (page) => {
    await showStatusBar(page, 'Phase 1', 'Test');
    let uebernommen = false;
    await showCMPOverride(page, 'Test-CMP', () => { uebernommen = true; });
    await page.click('#links', { timeout: 1000 });
    await clickPage(page, page.locator('#rechts'), { timeout: 1000 });
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('button')].map(b => b.dataset.ok)), ['1', '1']);

    await page.reload();
    await klickeKarte(page, 'Manuell übernehmen');
    await page.waitForTimeout(300);
    assert.equal(uebernommen, true);

    const wahl = enableCMPSelect(page, [{ key: 'x', name: 'X' }]);
    await klickeKarte(page, 'Manueller Modus');
    assert.deepEqual(await wahl, { type: 'manual' });
  });
});

test('Klick-Erfassung: Seite laedt beim Klick neu, Navigation davor', { timeout: 30_000 }, async () => {
  await mitSeite({ '/': '<button id="ok" onclick="location.reload()">Alle akzeptieren</button>' }, async (page) => {
    const klick = showClickPrompt(page, 'ACCEPT', { noneLabel: 'Keine Ablehnung möglich' });
    await page.waitForTimeout(200);
    await page.reload();
    await page.waitForTimeout(300);
    await page.evaluate(() => document.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await page.click('#ok');
    const { selector, tag, text } = await klick;
    assert.deepEqual({ selector, tag, text }, { selector: '#ok', tag: 'button', text: 'Alle akzeptieren' });
  });
});

test('Shop-Schritt: Abschluss im neuen Tab, Add-to-Cart mit Navigation', { timeout: 30_000 }, async () => {
  await mitServer({ '/': '<a target="_blank" href="/pdp">PDP</a>', '/pdp': '<a id="atc" href="/korb">Kaufen</a>', '/korb': 'Korb' },
    (basis) => mitBrowser(async (browser) => {
      const context = await browser.newContext();
      const collector = await createCollector(context, 'x');
      const page = await context.newPage();
      await page.goto(basis);
      const schritt = showEcomStepPrompt(page, 'Produkt-Seite', 2, 5);
      const [tab] = await Promise.all([context.waitForEvent('page'), page.click('a')]);
      await tab.waitForLoadState();
      await page.close();
      await klickeKarte(tab, 'Schritt abschließen');
      const antwort = await schritt;
      assert.equal(antwort.action, 'next');
      assert.equal(antwort.page, tab);

      const klick = showEcomClickWait(tab, collector.nextClick());
      await tab.waitForTimeout(200);
      await tab.click('#atc');
      assert.equal(await klick, 'click');
      await tab.waitForURL('**/korb');
      const abbruch = showEcomClickWait(tab, collector.nextClick());
      await klickeKarte(tab, 'Audit abschließen');
      assert.equal(await abbruch, 'done');
    }));
});
