// Datenschutz und Robustheit im echten Lauf: Zugangsdaten und Klartext landen weder im Report noch im
// HAR, und ein dataLayer, den JSON.stringify nicht verkraftet, wird trotzdem ausgewertet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { starte } from './audit-lauf.js';
import { mitServer } from './hilfen.js';

const SEITE = `<!DOCTYPE html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="script-src 'unsafe-inline'">
<div id="fakeconsent"><button id="fc_ba">Akzeptieren</button><button id="fc_bd">Ablehnen</button></div>
<button id="kauf">In den Warenkorb</button>
<script>
  const kreis = { event: 'zirkulaer' }; kreis.selbst = kreis;
  window.dataLayer = [null, kreis, { event: 'element', knoten: document.body, fenster: window },
    { event: 'login', user_data: { email: 'max@mustermann.de', phone_number: '+491701234567' } }];
  localStorage.setItem('kunde', JSON.stringify({ mail: 'max@mustermann.de' }));
  document.cookie = 'authToken=geheim-token';
  const hit = (text) => fetch(location.origin + '/hit?token=geheim-param', { method: 'POST', headers: { 'x-api-key': 'geheim-header' }, body: text });
  hit('email=max%40mustermann.de&password=geheim-body');
  document.getElementById('kauf').onclick = () => {
    const korb = { event: 'add_to_cart', knopf: event.target }; korb.selbst = korb;
    dataLayer.push(korb);
    location.href = '/korb';
  };
</script>`;

test('Audit mit schwierigem dataLayer: vollstaendig und ohne Geheimnisse', { timeout: 120_000 }, async () => {
  await mitServer({
    '/': (req, res) => res.writeHead(200, { 'content-type': 'text/html', 'set-cookie': 'sid=geheim-session; HttpOnly' }).end(SEITE),
    // Langsamer als das Klick-Timeout des Bedieners
    '/korb': (req, res) => setTimeout(() => res.writeHead(200, { 'content-type': 'text/html' })
      .end('<script>dataLayer = [{ event: "korb", werkzeug: Object.getOwnPropertyNames(window).filter(k => k.startsWith("__audit")) }]</script>'), 1500),
    '/hit': 'ok',
  }, async (basis) => {
    const { code, out } = await starte('audit.js', [
      '--url', basis.replace('//', '//nutzer:geheim-basic@') + '/', '--project', 'ci-browser/daten', '--cmp', 'fakecentrics',
      '--har', '--ecom', '--cookie', 'freischaltung=geheim-preset',
    ], [
      { karte: 'Schritt abschließen' }, { karte: 'Schritt abschließen' },
      { karte: 'Bereit' }, { seite: '#kauf' }, { karte: 'Audit abschließen' },
    ]);
    assert.equal(code, 0, out);
    const report = readFileSync(out.match(/Report: (.+\.md)/)[1].trim(), 'utf-8');
    const har = readFileSync(out.match(/HAR: +(.+\.har)/)[1].trim(), 'utf-8');
    for (const [name, text] of Object.entries({ report, har, out })) {
      assert.equal(text.match(/.{0,60}(geheim|mustermann|491701234567)/)?.[0], undefined, name);
    }
    assert.match(report, /"selbst": "\[Zirkelbezug\]"/);
    assert.match(report, /"fenster": "\[DOM-Objekt\]"/);
    assert.match(report, /"email": "redacted@example\.invalid"/);
    assert.match(report, /\| freischaltung \| [^|]+ \| `REDACTED` \|/);
    assert.match(report, /\| Add-to-Cart \| add_to_cart, korb \|/);
    assert.match(report, /"werkzeug": \[\]/, 'Hilfsfunktionen des Audits sind fuer die Seite nicht sichtbar');
    assert.match(har, /\/hit\?token=REDACTED/);
    assert.match(har, /"text": "email=redacted%40example\.invalid&password=REDACTED"/);
  });
});
