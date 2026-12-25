// Schwaerzung (lib/redact.js), Maskierung (lib/markdown.js) und Report-Pfad (lib/report-dir.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { redactText, redactCookie, redactHar } from '../lib/redact.js';
import { inline, codeBlock } from '../lib/markdown.js';
import { projectDir } from '../lib/report-dir.js';
import { buildHAR } from '../lib/har.js';
import { analyze, harToRequests } from '../flow-lib.js';
import { generateReport } from '../audit.js';
import { SEITE } from './szenario.js';

const HASH = 'a'.repeat(64);

test('Zugangsdaten und Klartext verschwinden, Struktur und Hashes bleiben', () => {
  const faelle = [
    ['https://user:geheim@staging.example.com/a', 'https://staging.example.com/a'],
    ['https://example.com/?token=abc123&x=1', 'https://example.com/?token=REDACTED&x=1'],
    ['?dl=https%3A%2F%2Fexample.com%2F%3Faccess_token%3Dabc%26x%3D1&en=page_view', '?dl=https%3A%2F%2Fexample.com%2F%3Faccess_token%3DREDACTED%26x%3D1&en=page_view'],
    ['?dl=https%3A%2F%2Fexample.com%2F%3Fmail%3Dmax%40mustermann.de', '?dl=https%3A%2F%2Fexample.com%2F%3Fmail%3Dredacted%40example.invalid'],
    ['x%253Dmax%252Btest%2540mustermann.de', 'x%253Dredacted%2540example.invalid'],
    ['ud[ph]=491701234567&ud[em]=' + HASH, 'ud[ph]=REDACTED&ud[em]=' + HASH],
    ['ud%5Bfn%5D=max', 'ud%5Bfn%5D=REDACTED'],
    ['em=tv.1~em.' + 'A'.repeat(43) + '~pn.%2B491701234567~fn0.Max', 'em=tv.1~em.' + 'A'.repeat(43) + '~pn.REDACTED~fn0.REDACTED'],
    ['{"phone_number":"+49 170","name":"Sneaker","phone":4917012345}', '{"phone_number":"REDACTED","name":"Sneaker","phone":"REDACTED"}'],
    [`{"phone":["${HASH}","0170 1"]}`, `{"phone":["${HASH}","REDACTED"]}`],
    ['{"d":"{\\"last_name\\":\\"Muster\\",\\"n\\":1}"}', '{"d":"{\\"last_name\\":\\"REDACTED\\",\\"n\\":1}"}'],
    ['{"password":"a\\"b"}', '{"password":"REDACTED"}'],
    ['--x\r\nContent-Disposition: form-data; name="ud[ph]"\r\n\r\n49170\r\n--x', '--x\r\nContent-Disposition: form-data; name="ud[ph]"\r\n\r\nREDACTED\r\n--x'],
  ];
  for (const [ein, aus] of faelle) {
    assert.equal(redactText(ein), aus);
    assert.equal(redactText(aus), aus, 'zweiter Durchlauf aendert nichts');
  }
});

test('Tracking-Parameter und Bibliotheks-URLs bleiben unveraendert', () => {
  for (const text of [
    'https://www.google-analytics.com/g/collect?v=2&tid=G-ABC123&cid=1.2&sid=123&gcs=G111&en=page_view&ep.name=Sneaker',
    'https://cdn.jsdelivr.net/npm/swiper@11.0.5/swiper.min.js', 'https://medium.com/@autor/artikel',
    '{"event":"login","isPhone":"no","device":"iphone"}',
  ]) assert.equal(redactText(text), text);
});

test('Lange Texte bremsen die Schwaerzung nicht aus', () => {
  const start = Date.now();
  for (const muster of ['a', '%25', '"a', 'a=', '\\"a', 'eyJa', 'a.', '~pn.']) redactText(muster.repeat(1_000_000 / muster.length));
  assert.ok(Date.now() - start < 10_000, `${Date.now() - start} ms`);
});

test('Cookies: Sitzungen geschwaerzt, Tracking-Cookies lesbar', () => {
  assert.equal(redactCookie({ name: 'x', value: 'abc', httpOnly: true }), 'REDACTED');
  assert.equal(redactCookie({ name: 'JSESSIONID', value: 'abc' }), 'REDACTED');
  assert.equal(redactCookie({ name: '_ga', value: 'GA1.1.2.3' }), 'GA1.1.2.3');
  assert.equal(redactCookie({ name: '_uetsid', value: 'abc' }), 'abc');
});

test('HAR: Header, Cookies und Antwort-Inhalte ohne Geheimnisse', () => {
  const har = redactHar({ log: { version: '1.2', pages: [{ title: 'https://u:p@example.com/' }], entries: [{
    pageref: 'page_1',
    request: {
      url: 'https://example.com/?session_token=geheim1', method: 'POST',
      headers: [{ name: 'Authorization', value: 'Bearer geheim2' }, { name: 'cookie', value: '_ga=geheim3; sid=geheim4' }],
      cookies: [{ name: 'sid', value: 'geheim4' }], queryString: [{ name: 'session_token', value: 'geheim1' }],
      postData: { mimeType: 'x', text: 'password=geheim5', params: [{ name: 'password', value: 'geheim5' }] },
    },
    response: {
      headers: [{ name: 'Set-Cookie', value: 'sid=geheim6; Path=/; HttpOnly' }], cookies: [],
      content: { mimeType: 'text/html', size: 9, text: 'geheim7' }, redirectURL: 'https://example.com/?token=geheim8',
    },
    _webSocketMessages: [{ data: '{"token":"geheim9"}' }],
  }] } });
  const text = JSON.stringify(har);
  assert.doesNotMatch(text, /geheim|u:p@/);
  assert.match(text, /_ga=REDACTED; sid=REDACTED/);
  assert.match(text, /sid=REDACTED; Path=\/; HttpOnly/);
  assert.equal(har.log.entries[0].response.content.mimeType, 'text/html');
});

test('Ein geschwaerztes HAR ergibt denselben Flow-Befund wie das Original', async () => {
  const { requests } = JSON.parse(readFileSync(new URL('../abgleich/referenz-requests.json', import.meta.url), 'utf-8'));
  const klartext = [
    'https://www.facebook.com/tr/?id=1&ev=Lead&ud[em]=max@mustermann.de&ud[ph]=491701234567&ud[fn]=max',
    'https://www.google-analytics.com/g/collect?v=2&tid=G-ABC1234567&en=lead&em=tv.1~em.max%40mustermann.de~pn.%2B491701234567',
    'https://www.google-analytics.com/g/collect?v=2&tid=G-ABC1234567&en=lead&ep.user_data.phone_number=%2B491701234567',
  ].map(url => ({ url }));
  const eintraege = [...requests, ...klartext].map((r, i) => ({
    url: r.url, method: r.method || 'GET', postData: r.body ?? null, headers: {}, phase: `p${i}`, startTime: 0,
  }));
  const har = buildHAR(eintraege, { creator: 'test', title: SEITE });
  assert.equal(JSON.stringify(har).match(/.{0,40}(mustermann|491701234567)/)?.[0], undefined);
  assert.deepEqual(await analyze(harToRequests(har), SEITE), await analyze(eintraege, SEITE));
});

test('Werte der Seite koennen den Report nicht umbauen', () => {
  assert.equal(inline('a|b\n# c `d` <img src=x> ![x](http://y)'), "a\\|b # c 'd' &lt;img src=x> ![x]\\(http://y)");
  assert.match(codeBlock('x\n```\n# frei'), /^````\nx\n```\n# frei\n````\n$/);
});

test('Audit-Report: Inhalte der Seite maskiert, geschwaerzt und begrenzt', () => {
  const boese = '</td>|\n\n## Eingeschleust <script>x</script>';
  const cookie = (name, value, httpOnly = false) => ({ name, value, httpOnly, domain: 'example.com', secure: true, sameSite: 'Lax' });
  const phase = {
    dataLayer: [], trackers: [{ key: null, vendor: 'Sonstige Third-Party', hostnames: ['x.test'], directions: [], types: [] }], consentMode: [], uetConsent: [],
    dataLayerDiff: [null, { event: boese }, { event: 'a\n```\n## Eingeschleust' }, { user_data: { email: 'max@mustermann.de', phone: '0170' } }, { x: 'y'.repeat(50_000) }],
    cookiesDiff: [cookie(boese, 'x'), cookie('sess', 'geheim', true)],
    localStorageDiff: { [boese]: boese, authToken: 'geheim', ...Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`k${i}`, 'v'])) },
  };
  const md = generateReport({
    project: 'p', url: 'https://u:geheim@example.com/', cmpName: boese, timestamp: '-', serviceWorkers: [boese],
    preConsent: { ...phase, cookies: [], localStorage: {} }, postAccept: phase, postReject: phase, deepAnalysis: null, sst: null,
    ecommerce: [{ name: 'Checkout', ...phase }],
  });
  assert.doesNotMatch(md, /geheim|mustermann/);
  assert.doesNotMatch(md.replace(/^(`{3,})json\n[\s\S]*?^\1$/gm, ''), /^## Eingeschleust|<script|<\/td/m);
  assert.match(md, /Eintrag gekuerzt, \d+ Zeichen/);
  assert.match(md, /weitere Eintraege nicht dargestellt/);
});

test('--project bleibt unter reports/', () => {
  const root = resolve('/tmp/reports');
  assert.equal(projectDir('kunde/shop', root), resolve(root, 'kunde/shop'));
  for (const p of ['../x', '..', '.', '', 'a/../../x', '/etc']) assert.throws(() => projectDir(p, root), /nicht unter reports/);
});
