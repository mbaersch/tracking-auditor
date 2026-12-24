// Gemeinsame Auswertung (analyzeRequests) und was darauf aufbaut: Tunnel muessen ueberall
// ankommen, blockierte Requests nirgends, und fremde URLs duerfen keinen Tracker ergeben.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeRequests, matchRequest, getSiteDomain } from '../lib/tracking-classify.js';
import { blockedByCSP, blockedTrackers } from '../lib/csp.js';
import { newServiceMap, collectServiceRecords } from '../lib/service-records.js';
import { analyzeRequestPayloads, detectSSTFromResponseBodies, countCustomLoaders } from '../audit.js';
import { analyzeSide, buildDiff, generateCompareReport } from '../compare.js';
import { analyze } from '../flow-lib.js';

const SEITE = 'https://www.example.com/';
const req = (url, extra = {}) => ({ url, method: 'GET', postData: null, phase: 'post-consent', ...extra });
const tunnel = (pfad, extra) => req(`https://sst.example.com/x1?p=${encodeURIComponent(Buffer.from(pfad).toString('base64'))}`, extra);
const TAGGRS = req(`https://sst.example.com/abc1?p=${'a'.repeat(24)}:${'b'.repeat(40)}`);
const seite = (pre, post) => ({
  getAll: () => [...pre, ...post],
  getByPhase: (p) => (p === 'pre-consent' ? pre : p === 'post-consent' ? post : []),
});
const key = (url) => matchRequest(url, SEITE)?.key ?? null;

test('Stape-Tunnel: Tracker, IDs, Consent Mode und Ads-Records', async () => {
  const requests = [
    tunnel('/g/collect?v=2&tid=G-ABC1234567&en=page_view&gcs=G100'),
    req('https://www.google-analytics.com/g/collect?v=2&tid=G-ABC1234567&en=page_view&gcs=G111'),
    tunnel('/pagead/conversion/123456789/?label=abc&value=5&currency_code=EUR&gcs=G111'),
  ];
  const a = analyzeRequests(requests, SEITE);
  assert.deepEqual(a.consentMode.map(p => p.gcs), ['G100', 'G111', 'G111'], 'Reihenfolge der Requests');
  assert.match(a.consentMode[0].url, /^sst\.example\.com \(Tunnel\)/);
  assert.ok(a.trackers.find(t => t.key === 'google-ads').directions.includes('sst-tunnel'));
  assert.deepEqual([...a.sst.measurementIds], ['G-ABC1234567']);
  assert.deepEqual(a.sst.collectEndpoints, [{ host: 'sst.example.com', path: '/g/collect (Tunnel)', tid: 'G-ABC1234567' }]);

  const services = newServiceMap();
  await collectServiceRecords(requests, SEITE, services);
  assert.deepEqual([...services.keys()].sort(), ['ga4', 'googleads']);

  const ohne = analyzeRequests(requests, SEITE, { decodeTunnels: false });
  assert.deepEqual(ohne.consentMode.map(p => p.gcs), ['G111']);
  assert.equal(ohne.trackers.find(t => t.key === 'google-ads'), undefined);
});

test('Vergleich: Consent Mode und TAGGRS hinter einem Tunnel sind sichtbar', async () => {
  const a = await analyzeSide(seite([tunnel('/g/collect?v=2&tid=G-ABC1234567&en=page_view&gcs=G100')], []), SEITE);
  const b = await analyzeSide(seite([], [TAGGRS, req('https://connect.facebook.net/en_US/fbevents.js', { blocked: 'csp' })]), SEITE);
  assert.equal(a.consentMode.type, 'Advanced');
  assert.deepEqual(b.all, []);
  const md = generateCompareReport(a, b, buildDiff(a, b), { labelA: 'A', labelB: 'B', urlA: SEITE, urlB: SEITE });
  assert.match(md, /B tunnelt Tracking verschluesselt \(TAGGRS\)/);
  assert.match(md, /CSP blockiert auf B: Meta Pixel/);
});

test('Flow: getunnelte Hits behalten ihre Phase und zaehlen einmal', async () => {
  const hash = 'a'.repeat(64);
  const r = await analyze([tunnel(`/g/collect?v=2&tid=G-ABC1234567&en=purchase&em=tv.1~em.${hash}`, { phase: 'checkout' }), TAGGRS], SEITE);
  assert.deepEqual(r.trackers.find(t => t.key === 'ga4').phases, ['checkout']);
  assert.deepEqual(r.pii.map(p => [p.provider, p.phases]), [['ga4', ['checkout']]]);
  assert.deepEqual(r.sst.stape.map(s => s.type), ['Stape Custom Loader', 'TAGGRS Custom Loader']);
});

test('matchRequest: Meta Pixel ist nur das Pixel, nicht das Facebook-SDK', () => {
  assert.equal(key('https://connect.facebook.net/en_US/fbevents.js'), 'meta-pixel');
  assert.equal(key('https://connect.facebook.net/signals/config/123?v=2.9'), 'meta-pixel');
  assert.equal(key('https://www.facebook.com/tr/?id=1&ev=PageView'), 'meta-pixel');
  assert.equal(key('https://www.facebook.com/tr?id=1&ev=PageView'), 'meta-pixel');
  assert.equal(key('https://connect.facebook.net/de_DE/sdk.js'), 'facebook-sdk');
  assert.equal(key('https://static.xx.fbcdn.net/rsrc.php/x.js'), 'facebook-sdk');
  assert.equal(key('https://www.facebook.com/translations/x'), null);
});

test('matchRequest: gtag/destination gehoert zum Dienst der ID, Clarity auf jedem Cluster', () => {
  const ziel = (id) => key(`https://www.googletagmanager.com/gtag/destination?id=${id}`);
  assert.deepEqual(['G-A1', 'AW-1', 'DC-1', 'GT-A1'].map(ziel), ['ga4', 'google-ads', 'floodlight', 'google-tag']);
  assert.equal(matchRequest('https://k.clarity.ms/collect', SEITE).type, 'event');
});

test('matchRequest: Muster gelten nur fuer den eigenen Host', () => {
  assert.equal(key('https://www.notfacebook.com/tr?id=1'), null);
  assert.equal(key('https://proxy.example.org/www.facebook.com/tr'), null);
  assert.equal(matchRequest('data:image/gif;base64,R0lGOD', SEITE), null);
  assert.equal(matchRequest('blob:https://www.example.com/1-2', SEITE), null);
  assert.equal(matchRequest('https://www.google-analytics.com/g/collect?v=2&en=constructor', SEITE).type, 'event');
});

test('getSiteDomain: IP-Adressen und co.at', () => {
  assert.equal(getSiteDomain('http://192.168.0.1/'), '192.168.0.1');
  assert.equal(getSiteDomain('https://shop.example.co.at/'), 'example.co.at');
});

test('blockedByCSP: nur tatsaechlich Blockiertes, je Ressource einmal', () => {
  const v = (blockedURI, effectiveDirective, disposition = 'enforce') => ({ blockedURI, effectiveDirective, disposition });
  const blocked = blockedByCSP([
    v('https://www.facebook.com/tr?id=1&r=1', 'img-src'),
    v('https://www.facebook.com/tr?id=1&r=2', 'img-src'),
    v('https://bat.bing.com/bat.js', 'script-src-elem', 'report'),
    v('inline', 'style-src-elem'),
    v('inline', 'script-src-elem'),
    v('https://fonts.example.org/a.woff2', 'font-src'),
  ], SEITE);
  assert.deepEqual(blocked.map(b => b.blockedURI), ['https://www.facebook.com/tr?id=1&r=1', 'inline', 'https://fonts.example.org/a.woff2']);
  assert.deepEqual(blockedTrackers(blocked), ['Meta Pixel']);
});

test('Meta-Setup: Pixel aus einer spaeteren Phase ergaenzt den Cookie-Befund', async () => {
  const deep = {
    features: { enhancedConversions: null, remarketing: [], metaSetup: null }, services: newServiceMap(),
    stapeTransports: [], taggrsTransports: [], dataClientTransports: [], googleSubTypes: new Set(), measurementIds: [],
    openai: { sdkLoads: new Set(), configFetches: [], pixels: new Map() },
  };
  await analyzeRequestPayloads([], [{ name: '_fbp' }], SEITE, deep);
  await analyzeRequestPayloads([req('https://connect.facebook.net/en_US/fbevents.js'),
    req('https://www.example.com/events-kalender', { method: 'POST' })], [], SEITE, deep);
  assert.deepEqual(deep.features.metaSetup, { hasBrowserPixel: true, hasFirstPartyEvents: false, hasFbpCookie: true });
});

test('Custom Loader: Container-Code ja, blosse Erwaehnung nein', () => {
  const container = "(window,'google_tag_manager');var data={\"resource\":{\"version\":\"1\",\"macros\":[{}]}};var id='GTM-ABC123';";
  const plugin = "var cfg={host:'https://www.googletagmanager.com',id:'GTM-ABC123'};gtag('config','G-ABC12345');";
  assert.deepEqual(detectSSTFromResponseBodies([
    { url: 'https://www.example.com/x7.js', body: container },
    { url: 'https://www.example.com/plugin.js', body: plugin },
  ]), [{ url: 'https://www.example.com/x7.js', fingerprints: [{ type: 'GTM Container Code', ids: ['GTM-ABC123'] }] }]);
});

test('Adblocker-Probe eines Loaders ist kein GA4-Hit', () => {
  const a = analyzeRequests([req('https://analytics.google.com/g/collect?a=adblocker_check', { method: 'HEAD' })], SEITE);
  assert.deepEqual(a.trackers, []);
  assert.deepEqual(a.sent, []);
});

test('Custom Loader: per URL und am Inhalt erkannt zaehlt einmal', () => {
  const loaders = analyzeRequests([tunnel('/gtm.js?id=GTM-ABC123')], SEITE).sst.loaders;
  const datei = (host, id) => ({ url: `https://${host}/x1.js`, fingerprints: [{ type: 'GTM Container Code', ids: [id] }] });
  assert.equal(countCustomLoaders({ loaders, customLoaders: [datei('sst.example.com', 'GTM-ABC123')] }), 1);
  assert.equal(countCustomLoaders({ loaders, customLoaders: [datei('sst.example.com', 'GTM-ZZZ999')] }), 2);
});
