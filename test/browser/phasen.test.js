// Grenze zwischen den Consent-Phasen: Ein Hit vor dem Klick darf nie als "nach Accept" oder
// "trotz Reject" gelten, auch wenn er nach der Bestandsaufnahme oder vor der Bestaetigung lief.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { chromium } from '../../lib/playwright.js';
import { createCollector } from '../../lib/collector.js';
import { openPage } from '../../lib/page-load.js';
import { measureSide } from '../../compare.js';
import { startServer } from '../../test-pages/server.mjs';
import { auditSeite, starte } from './audit-lauf.js';

const gcsJePhase = (entries, phaseOf, urlOf) => {
  const result = {};
  for (const e of entries.filter(x => urlOf(x).includes('/g/collect'))) {
    (result[phaseOf(e)] ??= new Set()).add(new URL(urlOf(e)).searchParams.get('gcs'));
  }
  return Object.fromEntries(Object.entries(result).map(([k, v]) => [k, [...v]]));
};

/** Kleiner Server: Pfad -> HTML oder Handler. */
async function mitServer(seiten, fn) {
  const server = createServer((req, res) => {
    const seite = seiten[new URL(req.url, 'http://x').pathname];
    if (typeof seite === 'function') return seite(req, res);
    res.writeHead(seite === undefined ? 404 : 200, { 'content-type': 'text/html' }).end(seite ?? '');
  });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  try { return await fn(`http://127.0.0.1:${server.address().port}`); } finally { server.closeAllConnections(); server.close(); }
}

async function mitBrowser(fn) {
  const browser = await chromium.launch();
  try { return await fn(browser); } finally { await browser.close(); }
}

test('Audit: Grenze am Accept- und Reject-Klick, jeder Request einmal im HAR', { timeout: 240_000 }, async () => {
  const { code, out, report, har } = await auditSeite('phasen-test.html', 'phasen', ['--har']);
  assert.equal(code, 0, out);
  assert.deepEqual(gcsJePhase(har, e => e._phase, e => e.request.url), {
    'pre-consent': ['G100'], 'post-accept': ['G111'], 'reject-pre': ['G100'],
  });
  const nummern = har.filter(e => e._phase === 'pre-consent' || e._phase === 'post-accept')
    .map(e => new URL(e.request.url).searchParams.get('nr')).filter(Boolean);
  assert.equal(new Set(nummern).size, nummern.length, 'Request doppelt im HAR');
  assert.match(report, /\| Google Analytics 4 \| ja \| ja \| – \|/);
});

test('Vergleich: Grenze ist der Klick im Banner, nicht die Bestaetigung', { timeout: 60_000 }, async () => {
  const server = await startServer();
  try {
    await mitBrowser(async (browser) => {
      const lauf = measureSide(browser, `http://127.0.0.1:${server.address().port}/phasen-test.html`, 'Test', 500);
      let page;
      while (!(page = browser.contexts()[0]?.pages()[0])) await new Promise(ok => setTimeout(ok, 50));
      await page.locator('#__compare-card-btn.--ready').waitFor();
      await page.click('#fc_ba');
      await page.waitForTimeout(1000);
      await page.click('#__compare-card-btn');
      const { collector } = await lauf;
      assert.deepEqual(gcsJePhase(collector.getAll(), e => e.phase, e => e.url), {
        'pre-consent': ['G100'], 'post-consent': ['G111'],
      });
    });
  } finally {
    server.close();
  }
});

test('Collector: iframe-Klick, neuer Tab, Redirect und Skript-Klick', { timeout: 60_000 }, async () => {
  await mitServer({
    '/': '<iframe src="/banner"></iframe><a id="tab" target="_blank" href="/tab">Tab</a><div id="__audit-x">Overlay</div>',
    '/banner': '<button onclick="parent.fetch(\'/nach-klick\')">OK</button>',
    '/tab': '<script>fetch("/im-tab")</script>',
    '/langsam': (_req, res) => setTimeout(() => res.writeHead(302, { location: '/ziel' }).end(), 600),
  }, (basis) => mitBrowser(async (browser) => {
    const context = await browser.newContext();
    const collector = await createCollector(context, 'vor');
    const page = await context.newPage();
    assert.deepEqual(await openPage(page, basis), { error: null, status: 200, timedOut: false });
    assert.deepEqual(await page.evaluate(() => Object.keys(window).filter(k => k.includes('__audit_click'))), [], 'Binding fuer die Seite sichtbar');

    const since = Date.now();
    await page.evaluate(() => { fetch('/langsam'); });
    await page.waitForTimeout(200);
    await page.frameLocator('iframe').locator('button').click();
    await page.waitForTimeout(800);
    // Weder Overlay- noch Skript-Klicks verschieben die Grenze.
    await page.click('#__audit-x');
    await page.evaluate(() => document.getElementById('__audit-x').parentElement.click());
    assert.equal(collector.startPhaseAtClick('nach', { since }), true);

    await page.click('#tab');
    await page.waitForTimeout(800);
    const phase = (pfad) => collector.getAll().filter(e => new URL(e.url).pathname === pfad).map(e => e.phase);
    assert.deepEqual(phase('/langsam'), ['vor']);
    assert.deepEqual(phase('/ziel'), ['vor'], 'Redirect eines Requests von vor dem Klick');
    assert.deepEqual(phase('/nach-klick'), ['nach']);
    assert.deepEqual(phase('/im-tab'), ['nach']);

    // Ohne neuen Klick gilt der Ersatz-Zeitpunkt.
    await page.waitForTimeout(50);
    assert.equal(collector.startPhaseAtClick('dritte', { since: Date.now() }), false);
    assert.deepEqual(phase('/im-tab'), ['nach']);
  }));
});

test('openPage: Fehler, Fehlerstatus und nur langsame Seiten unterscheiden', { timeout: 60_000 }, async () => {
  await mitServer({
    '/endlos': '<script>setInterval(() => fetch("/x"), 100)</script>',
    '/stumm': () => {},
    '/gesperrt': (_req, res) => res.writeHead(403, { 'content-type': 'text/html' }).end('nein'),
  }, (basis) => mitBrowser(async (browser) => {
    const oeffne = async (url) => {
      const page = await browser.newPage();
      try { return await openPage(page, url, { timeout: 1500 }); } finally { await page.close(); }
    };
    assert.deepEqual(await oeffne(`${basis}/endlos`), { error: null, status: 200, timedOut: true });
    assert.match((await oeffne(`${basis}/stumm`)).error, /keine Antwort innerhalb von 1.5 s/);
    assert.equal((await oeffne(`${basis}/gesperrt`)).status, 403);
    assert.match((await oeffne('http://127.0.0.1:9/')).error, /ERR_/);
    assert.match((await oeffne('example.com')).error, /invalid URL/);
  }));
});

test('Nicht erreichbare Seite: Abbruch statt Report', { timeout: 60_000 }, async () => {
  const url = 'http://127.0.0.1:9/';
  const laeufe = await Promise.all([
    starte('audit.js', ['--url', url, '--project', 'ci-browser/fehler']),
    starte('compare.js', ['--url-a', url, '--url-b', url, '--project', 'ci-browser/fehler']),
    starte('flow-recorder.js', ['--url', url, '--label', 'x', '--project', 'ci-browser/fehler', '--headless']),
  ]);
  for (const { code, out } of laeufe) {
    assert.equal(code, 1, out);
    assert.match(out, /konnte nicht geladen werden/);
    assert.doesNotMatch(out, /Report:/);
  }
});

test('Audit: Ladefehler im Shop-Schritt und im Reject-Durchlauf stehen im Report', { timeout: 240_000 }, async () => {
  let aufrufe = 0;
  const banner = '<div id="fakeconsent" style="position:fixed;bottom:0"><button id="fc_bd">Nein</button><button id="fc_ba">Ja</button></div>';
  await mitServer({
    '/': (req, res) => {
      if (++aufrufe > 1) return req.socket.destroy();
      res.writeHead(200, { 'content-type': 'text/html' }).end(banner);
    },
  }, async (basis) => {
    const { code, out, report } = await starte('audit.js', ['--url', `${basis}/`, '--cmp', 'fakecentrics', '--project', 'ci-browser/ladefehler', '--category', '/fehlt', '--add-to-cart', '#fehlt'])
      .then(async (r) => ({ ...r, report: await import('node:fs').then(fs => fs.readFileSync(r.out.match(/Report: (.+\.md)/)[1].trim(), 'utf-8')) }));
    assert.equal(code, 0, out);
    assert.match(report, /### Kategorie-Seite\n\n\*\*⚠ Schritt nicht ausgefuehrt:\*\* HTTP 404/);
    assert.match(report, /### Add-to-Cart\n\n\*\*⚠ Schritt nicht ausgefuehrt:\*\* Klick auf/);
    assert.doesNotMatch(report, /Fehlende Events/);
    assert.match(report, /Nicht geprueft:\*\* Die Seite wurde im zweiten Browser nicht geladen/);
  });
});
