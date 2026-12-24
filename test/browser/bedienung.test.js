// Ganze Laeufe mit Bedienung im Browser: interaktiver Audit, Lernmodus, geschlossene Fenster.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mitServer } from './hilfen.js';
import { starte } from './audit-lauf.js';

const BANNER = `<script>
  if (!document.cookie.includes('c=')) document.write('<div id="fakeconsent" style="position:fixed;top:0;left:0;right:0;z-index:2147483647">'
    + '<button id="fc_bd" onclick="wahl(0)">Nein</button><button id="fc_ba" onclick="wahl(1)">Ja</button></div>');
  function wahl(c) { document.cookie = 'c=' + c + ';path=/'; location.reload(); }
</script>`;

test('Audit interaktiv: Banner oben, das nach der Wahl neu laedt, und Shop-Schritte', { timeout: 120_000 }, async () => {
  await mitServer({
    '/': `${BANNER}<h1>Shop</h1>`,
    '/sw.js': (_req, res) => res.writeHead(200, { 'content-type': 'text/javascript' }).end(''),
    '/pdp': '<script>dataLayer=[]; navigator.serviceWorker.register("/sw.js?v=1")</script><a id="atc" style="margin-left:200px" href="/korb" onclick="dataLayer.push({event:\'add_to_cart\'})">Kaufen</a>', '/korb': 'Korb',
  }, async (basis) => {
    const { code, out } = await starte('audit.js', ['--url', `${basis}/`, '--project', 'ci-browser/interaktiv', '--ecom'], [
      { karte: 'Schritt abschließen' }, { oeffne: '/pdp' }, { karte: 'Schritt abschließen' },
      { karte: 'Bereit' }, { seite: '#atc' }, { karte: 'Audit abschließen' },
    ]);
    assert.equal(code, 0, out);
    assert.match(out, /Accept-Button geklickt/);
    assert.match(out, /Reject-Button geklickt/);
    assert.match(out, /Navigation erkannt: .*\/pdp → .*\/korb/);
    const report = readFileSync(out.match(/Report: (.+\.md)/)[1].trim(), 'utf-8');
    assert.match(report.split('### Add-to-Cart')[1], /add_to_cart/);
    // Erst nach dem Consent registriert
    assert.match(report, /- Service Worker geladen: `http:\/\/127\.0\.0\.1:\d+\/sw\.js`/);
    assert.doesNotMatch(report, /Keine Service Worker erkannt/);
  });
});

test('Fenster geschlossen: Audit und Lernen brechen ab, der Recorder wertet aus', { timeout: 60_000 }, async () => {
  await mitServer({ '/': '<h1>ohne CMP</h1>' }, async (basis) => {
    const ende = [{ schliesse: true }];
    const klick = { warte: 'Warte auf Klick' };
    const [audit, learn, flow] = await Promise.all([
      starte('audit.js', ['--url', `${basis}/`, '--project', 'ci-browser/zu', '--cmp', 'mediawiki'], [{ karte: 'Cookies akzeptiert' }, ...ende]),
      starte('learn.js', ['--url', `${basis}/`], [klick, ...ende]),
      starte('flow-recorder.js', ['--url', `${basis}/`, '--label', 'zu', '--project', 'ci-browser/zu', '--headless'], [{ karte: 'Produktseite' }, ...ende]),
    ]);
    assert.equal(learn.code, 1, learn.out);
    assert.match(learn.out, /Lernen abgebrochen: Das Browserfenster wurde geschlossen/);
    assert.equal(flow.code, 0, flow.out);
    assert.match(flow.out, /Fenster geschlossen — analysiere/);
    assert.equal(audit.code, 1, audit.out);
    assert.match(audit.out, /Audit abgebrochen: Das Browserfenster wurde geschlossen/);
  });
});

test('learn.js: Klick erfassen, Selektor bestaetigen, bestehenden Eintrag verwenden', { timeout: 60_000 }, async () => {
  const vorher = readFileSync(new URL('../../cmp-library.json', import.meta.url), 'utf-8');
  await mitServer({ '/': BANNER }, async (basis) => {
    const { code, out } = await starte('learn.js', ['--url', `${basis}/`], [
      { warte: 'ACCEPT-Button' }, { seite: '#fc_ba' }, { karte: 'Verwenden' },
      { warte: 'REJECT-Button' }, { seite: '#fc_bd' }, { karte: 'Verwenden' }, { karte: 'Ja, verwenden' },
    ]);
    assert.equal(code, 0, out);
    assert.match(out, /Verwende bestehenden Eintrag "Fakecentrics"/);
  });
  assert.equal(readFileSync(new URL('../../cmp-library.json', import.meta.url), 'utf-8'), vorher);
});
