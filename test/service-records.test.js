// Hash-Status und Verdichtung der Nutzerdaten: Diese Angaben sind Datenschutz-Aussagen im Report.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseRequestsAsync, piiFromRecord, hashLabel, accountId } from '../pii-lib/index.js';
import { newServiceMap, collectServiceRecords, formatServiceTable, enhancedConversionsFrom } from '../lib/service-records.js';

const SEITE = 'https://www.example.com/';
const HASH = 'a'.repeat(64);
const uet = (pid) => `https://bat.bing.com/action/0?ti=1&evt=pageLoad&pid=${encodeURIComponent(pid)}`;
const ga4 = (query) => `https://www.google-analytics.com/g/collect?v=2&tid=G-ABC1234567&en=purchase&${query}`;

async function label(url) {
  const [rec] = await parseRequestsAsync(url, null, SEITE);
  return hashLabel(piiFromRecord(rec));
}
async function tabelle(...urls) {
  const services = newServiceMap();
  await collectServiceRecords(urls.map(url => ({ url, postData: null, phase: 'post-accept' })), SEITE, services);
  return formatServiceTable(services);
}

test('hashLabel: Klartext neben einem Hash bleibt sichtbar', async () => {
  assert.equal(await label(uet(`em=${HASH}`)), 'gehasht');
  assert.equal(await label(uet('em=foo@example.com')), 'Klartext');
  assert.equal(await label(uet(`em=foo@example.com&ph=${HASH}`)), 'teils Klartext');
});

test('hashLabel: GA4 em-Token, Land und PLZ duerfen im Klartext stehen', async () => {
  assert.equal(await label(ga4(`em=tv.1~em.${HASH}`)), 'gehasht');
  assert.equal(await label(ga4(`em=tv.1~em.${HASH}~co.DE~pc.12345`)), 'gehasht');
});

test('Tabelle: ein Klartext-Request faellt neben gehashten auf', async () => {
  assert.match(await tabelle(uet(`em=${HASH}`)), /E-Mail \(gehasht\)/);
  assert.match(await tabelle(uet(`em=${HASH}`), uet('em=foo@example.com')), /E-Mail \(⚠ teils Klartext\)/);
});

test('Gespiegelte Google-Ads-Hits: Nutzerdaten unabhaengig von der Reihenfolge', async () => {
  const leer = 'https://www.google.com/ccm/form-data/123456789?gcs=G111&ec_mode=a';
  const mitEmail = `${leer}&em=tv.1~em.${HASH}`;
  for (const urls of [[leer, mitEmail], [mitEmail, leer]]) {
    const md = await tabelle(...urls);
    assert.match(md, /E-Mail \(gehasht\)/);
    assert.match(md, /\| upd \|/, 'als ein Signal gezaehlt');
  }
});

test('Enhanced Conversions: "hashed email" nur bei gehashter E-Mail', async () => {
  const ec = async (url) => enhancedConversionsFrom(await parseRequestsAsync(url, null, SEITE));
  assert.equal((await ec(ga4(`em=tv.1~em.${HASH}`))).hasHashedEmail, true);
  assert.equal((await ec(ga4(`em=tv.1~pn.${HASH}`))).hasHashedEmail, false);
});

test('hashLabel: Meta-Klartext wird gemeldet, auch neben einer Maske', async () => {
  const meta = async (felder) => {
    const [rec] = await parseRequestsAsync(`https://www.facebook.com/tr/?id=1&ev=Lead&${felder}`, null, 'https://www.example.com/');
    return hashLabel(piiFromRecord(rec));
  };
  const hash = 'a'.repeat(64);
  assert.equal(await meta('ud[em]=max@example.com&cud[em]=***@*******.***'), 'Klartext');
  assert.equal(await meta(`ud[em]=max@example.com&ud[ph]=${hash}`), 'teils Klartext');
  assert.equal(await meta(`ud[em]=${hash}&cud[em]=***@*******.***`), 'gehasht');
  assert.equal(await meta('cud[em]=***@*******.***'), null);
});

test('Seznam SEM: Purchase mit Wert, Bestellung, Artikel, Nutzerdaten und Consent', async () => {
  const { requests } = JSON.parse(readFileSync(new URL('../abgleich/referenz-requests.json', import.meta.url), 'utf-8'));
  const { url, body } = requests.find(r => r.id === 'seznam-sem-purchase');
  const zeile = async (postData) => {
    const services = newServiceMap();
    await collectServiceRecords([{ url, postData, phase: 'post-accept' }], SEITE, services);
    return formatServiceTable(services);
  };
  assert.match(await zeile(body), /\| Purchase \| 1× \(CZK\) \| 1 \| 1 \| E-Mail, Telefon, Name \(gehasht\) \| granted \|/);

  const gemischt = JSON.parse(body);
  gemischt.consent_mode = { ad_storage: 'denied', analytics_storage: 'granted' };
  assert.match(await zeile(JSON.stringify(gemischt)), /\| adStorage=denied analyticsStorage=granted \|/);

  const [rec] = await parseRequestsAsync(url, body, SEITE);
  assert.equal(accountId(rec), 'abc123def456ghi789jkl012');
});
