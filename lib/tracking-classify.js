// ── lib/tracking-classify.js ─────────────────────────────────────────────────
//
// Gemeinsamer Tracking-Klassifikations- und SST-Kern fuer audit.js, compare.js
// und flow-lib.js. Frueher lagen diese Funktionen wortgleich in audit.js UND
// compare.js (und flow-lib.js importierte sie ausgerechnet aus dem CLI-Skript
// compare.js) -- das ist auseinandergedriftet (Consent-Mode-Erkennung). Ab jetzt
// EINE kanonische Quelle. Aenderungen hier wirken auf alle drei Consumer.

import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { parseGoogleAdsRequest } from '../pii-lib/googleads.js';
import { parseStapeDataClient } from '../pii-lib/stapedata.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

// ── Vendor Library (Single Source) ───────────────────────────────────────────
export const VENDORS = JSON.parse(
  readFileSync(resolve(__dirname, '..', 'tracking-vendors.json'), 'utf-8')
);

// ── URL-Helpers ───────────────────────────────────────────────────────────────

export function getHostname(urlStr) {
  try { return new URL(urlStr).hostname; } catch { return null; }
}

// Zweistufige Public-Suffixe, bei denen die reine slice(-2)-Heuristik die
// Registrable Domain falsch bestimmt (example.co.uk -> "co.uk", wodurch jeder
// *.co.uk-Host faelschlich als First-Party gilt). Kuratierte Liste der gaengigen
// Faelle (EU/DACH + haeufige internationale) statt voller PSL-Abhaengigkeit.
const SECOND_LEVEL_SUFFIXES = new Set([
  'co.uk', 'org.uk', 'me.uk', 'gov.uk', 'ac.uk', 'ltd.uk', 'plc.uk', 'net.uk',
  'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au', 'id.au',
  'co.nz', 'net.nz', 'org.nz', 'govt.nz',
  'co.za', 'org.za', 'net.za',
  'com.br', 'net.br', 'org.br', 'gov.br',
  'co.jp', 'or.jp', 'ne.jp', 'go.jp',
  'com.tr', 'org.tr', 'net.tr',
  'co.in', 'net.in', 'org.in', 'gov.in',
  'co.at', 'or.at', 'ac.at', 'gv.at',
  'com.pl', 'net.pl', 'org.pl', 'com.gr', 'com.pt', 'com.es', 'com.ro', 'com.hr', 'com.cy', 'com.mt',
  'co.il', 'co.kr', 'co.id', 'co.th', 'co.ke', 'com.my', 'com.ph', 'com.vn', 'com.sa', 'com.eg', 'com.ng', 'com.pe',
  'com.mx', 'com.ar', 'com.co', 'com.sg', 'com.hk', 'com.tw', 'com.cn', 'com.ua',
]);

export function getSiteDomain(urlStr) {
  const h = getHostname(urlStr);
  if (!h) return null;
  if (/^[\d.]+$/.test(h)) return h; // IPv4 hat keine Registrable Domain
  const parts = h.split('.');
  if (parts.length < 2) return h;
  const lastTwo = parts.slice(-2).join('.');
  // Zweistufiges Suffix (co.uk) -> dritte Ebene mitnehmen (example.co.uk)
  if (parts.length >= 3 && SECOND_LEVEL_SUFFIXES.has(lastTwo)) {
    return parts.slice(-3).join('.');
  }
  return lastTwo;
}

export function truncate(str, max = 80) {
  if (!str) return '';
  const s = String(str);
  return s.length > max ? s.slice(0, max) + '...' : s;
}

// ── Vendor-Klassifikation ─────────────────────────────────────────────────────

/**
 * Muster aus tracking-vendors.json gegen eine URL. Mit fuehrendem "/" gilt es irgendwo im
 * Pfad, sonst beginnt es mit dem Host (auch als Subdomain) -- "facebook.com/tr" trifft
 * nicht "notfacebook.com/tr". `exact`: dahinter darf der Pfad nur mit "/" weitergehen.
 */
function matchesPattern(u, { pattern, exact }) {
  if (pattern.startsWith('/')) return u.pathname.includes(pattern);
  const hostpath = u.hostname + u.pathname;
  let end = -1;
  if (hostpath.startsWith(pattern)) end = pattern.length;
  else {
    const i = hostpath.indexOf('.' + pattern);
    if (i >= 0 && i < u.hostname.length) end = i + 1 + pattern.length;
  }
  if (end < 0) return false;
  return !exact || end === hostpath.length || hostpath[end] === '/';
}

/**
 * Match a request URL against the vendor library.
 * Returns { key, vendor, product, category, direction, type, hostname } or null (same-domain, not http/ws).
 * Priority: scripts (with identify) > scripts (without) > endpoints > domains > unknown third-party.
 */
export function matchRequest(requestUrl, siteHost) {
  let u;
  try { u = new URL(requestUrl); } catch { return null; }
  if (!/^(https?|wss?):$/.test(u.protocol)) return null; // data:, blob:, chrome-extension:

  const hostname = u.hostname;
  if (getSiteDomain(requestUrl) === getSiteDomain(siteHost)) return null;

  // Pass 1: Scripts with identify constraint (most specific)
  for (const [key, v] of Object.entries(VENDORS)) {
    for (const s of (v.scripts || [])) {
      if (!s.identify) continue;
      if (!matchesPattern(u, s)) continue;
      const paramVal = u.searchParams.get(s.identify.param);
      if (paramVal && new RegExp(s.identify.match, 'i').test(paramVal)) {
        return { key, vendor: v.vendor, product: v.product, category: v.category, direction: 'script', type: null, hostname };
      }
    }
  }

  // Pass 2: Scripts without identify constraint
  for (const [key, v] of Object.entries(VENDORS)) {
    for (const s of (v.scripts || [])) {
      if (s.identify) continue;
      if (matchesPattern(u, s)) {
        return { key, vendor: v.vendor, product: v.product, category: v.category, direction: 'script', type: null, hostname };
      }
    }
  }

  // Pass 3: Endpoints with identify first — same path, owner decided by a param
  // (ccm/collect with tid=DC- is Floodlight, otherwise Google Ads)
  for (const [key, v] of Object.entries(VENDORS)) {
    for (const ep of (v.endpoints || [])) {
      if (!ep.identify || !matchesPattern(u, ep)) continue;
      const paramVal = u.searchParams.get(ep.identify.param);
      if (paramVal && new RegExp(ep.identify.match, 'i').test(paramVal)) {
        return { key, vendor: v.vendor, product: v.product, category: v.category, direction: 'request', type: ep.type || null, hostname };
      }
    }
  }

  // Pass 4: Endpoints (with optional classify)
  for (const [key, v] of Object.entries(VENDORS)) {
    for (const ep of (v.endpoints || [])) {
      if (ep.identify) continue;
      if (!matchesPattern(u, ep)) continue;
      let type = ep.type || null;
      if (ep.classify) {
        const paramVal = u.searchParams.get(ep.classify.param);
        if (paramVal && Object.hasOwn(ep.classify.values, paramVal)) {
          type = ep.classify.values[paramVal];
        } else {
          type = ep.classify.default || 'event';
        }
      }
      return { key, vendor: v.vendor, product: v.product, category: v.category, direction: 'request', type, hostname };
    }
  }

  // Pass 5: Domain fallback
  for (const [key, v] of Object.entries(VENDORS)) {
    for (const d of (v.domains || [])) {
      if (d.includes('/')) {
        if (matchesPattern(u, { pattern: d })) {
          return { key, vendor: v.vendor, product: v.product, category: v.category, direction: 'domain', type: null, hostname };
        }
      } else {
        if (hostname === d || hostname.endsWith('.' + d)) {
          return { key, vendor: v.vendor, product: v.product, category: v.category, direction: 'domain', type: null, hostname };
        }
      }
    }
  }

  // Unknown third-party
  return { key: null, vendor: 'Sonstige Third-Party', product: null, category: null, direction: 'unknown', type: null, hostname };
}

/**
 * Deduplicate matched requests by product key (or hostname for unknown).
 * Returns [{ key, vendor, product, category, hostnames, directions, types }].
 */
export function deduplicateMatches(matches) {
  const map = new Map();
  for (const m of matches) {
    if (!m) continue;
    const groupKey = m.key || ('_tp_' + m.hostname);
    if (!map.has(groupKey)) {
      map.set(groupKey, {
        key: m.key, vendor: m.vendor, product: m.product, category: m.category,
        hostnames: new Set(), directions: new Set(), types: new Set(),
      });
    }
    const entry = map.get(groupKey);
    if (m.hostname) entry.hostnames.add(m.hostname);
    entry.directions.add(m.direction);
    if (m.type) entry.types.add(m.type);
  }
  return [...map.values()].map(e => ({
    ...e,
    hostnames: [...e.hostnames],
    directions: [...e.directions],
    types: [...e.types],
  }));
}

// ── First-Party Collect (Server-Container) ────────────────────────────────────

/** GA4 hit by shape (v=2 + tid=G-), regardless of host -- also when a server container receives it. */
export function isGa4CollectUrl(requestUrl) {
  try {
    const u = new URL(requestUrl);
    return u.pathname.endsWith('/g/collect') && u.searchParams.get('v') === '2' &&
      /^G-[A-Z0-9]+$/i.test(u.searchParams.get('tid') || '');
  } catch { return false; }
}

/**
 * Matomo/Piwik-PRO tracking API hit by its mandatory params, regardless of host and path
 * (self-hosted installs rename both). Only sees query params, not POST bodies.
 */
export function isMatomoHitUrl(requestUrl) {
  try {
    const u = new URL(requestUrl);
    return u.searchParams.get('rec') === '1' && /^\w+$/.test(u.searchParams.get('idsite') || '');
  } catch { return false; }
}

// Google Ads hit on the site's own domain (Google tag gateway: <path>/as/p/c/,
// <path>/as/d/ccm/conversion/, <path>/d/ccm/form-data; sGTM) -> synthetic vendor URL per signal,
// so the tracker table gets the usual product and type.
const ADS_SIGNAL_URL = {
  conversion: 'https://www.googleadservices.com/pagead/conversion/',
  remarketing: 'https://www.googleadservices.com/pagead/1p-user-list/',
  upd: 'https://www.googleadservices.com/ccm/form-data',
  measurement: 'https://www.google.com/ccm/collect',
};

/**
 * Tracker hits sent straight to the site's own domain: GA4 to a server container
 * (server_container_url) and self-hosted Matomo. matchRequest drops same-domain requests,
 * so without this they would be missing from tracker and consent tables. Accepts URL strings or {url} objects.
 */
export function extractFirstPartyCollectMatches(requests, siteHost) {
  const siteDomain = getSiteDomain(siteHost);
  const matches = [];
  for (const r of requests) {
    const url = typeof r === 'string' ? r : r && r.url;
    if (!url || getSiteDomain(url) !== siteDomain) continue;
    const u = new URL(url);
    if (isGa4CollectUrl(url)) {
      const m = matchRequest('https://www.google-analytics.com/g/collect' + u.search, siteHost);
      if (m && m.key) matches.push({ ...m, direction: 'sst-collect', hostname: u.hostname });
    } else if (isMatomoHitUrl(url)) {
      const synthetic = u.pathname.endsWith('/ppms.php')
        ? 'https://x.piwik.pro/ppms.php' : 'https://x.matomo.cloud/matomo.php';
      const m = matchRequest(synthetic + u.search, siteHost);
      if (m && m.key) matches.push({ ...m, direction: 'first-party', hostname: u.hostname });
    } else {
      const ads = parseGoogleAdsRequest(url, null, siteHost);
      const synthetic = ads && ADS_SIGNAL_URL[ads.signalType];
      const m = synthetic && matchRequest(synthetic, siteHost);
      if (m && m.key) matches.push({ ...m, direction: 'first-party', hostname: u.hostname });
    }
  }
  return matches;
}

// ── Stape Custom Loader Detection ─────────────────────────────────────────────

/**
 * Maps a decoded Google transport path to its canonical first-party Google host.
 * The vendor-library endpoint patterns are host-bound (e.g. "google-analytics.com/g/collect"),
 * so a Stape-tunneled hit (which carries the first-party loader host) can only be
 * classified after the synthetic URL is rebuilt on the original Google host.
 */
export const STAPE_PATH_HOSTS = [
  { prefix: '/g/collect', host: 'www.google-analytics.com' },
  { prefix: '/j/collect', host: 'www.google-analytics.com' },
  { prefix: '/collect', host: 'www.google-analytics.com' },
  { prefix: '/gtag/js', host: 'www.googletagmanager.com' },
  { prefix: '/gtm.js', host: 'www.googletagmanager.com' },
  { prefix: '/pagead/', host: 'googleadservices.com' },
  { prefix: '/activity', host: 'fls.doubleclick.net' },
];

export function canonicalGoogleHost(decodedPath) {
  for (const { prefix, host } of STAPE_PATH_HOSTS) {
    if (decodedPath.startsWith(prefix)) return host;
  }
  return null;
}

/**
 * Detects Stape custom loader transport: Query params with Base64-encoded
 * Google URLs (e.g. /gtag/js?id=G-XXX or /g/collect?v=2&tid=G-XXX).
 * Returns { host, googleHost, encodedParam, decodedPath, originalUrl } or null.
 */
export function tryDecodeStapeTransport(requestUrl) {
  try {
    const u = new URL(requestUrl);
    for (const [key, value] of u.searchParams) {
      if (!value || value.length < 10) continue;
      try {
        const bytes = Buffer.from(decodeURIComponent(value), 'base64');
        const decoded = bytes.toString('utf-8');
        const googleHost = canonicalGoogleHost(decoded);
        if (googleHost) {
          return {
            host: u.hostname,
            googleHost,
            encodedParam: key,
            decodedPath: decoded,
            encoding: 'base64',
            originalUrl: requestUrl,
          };
        }
        const xorPath = decodeStapeXorLoader(bytes, u.pathname);
        if (xorPath) {
          return {
            host: u.hostname,
            googleHost: canonicalGoogleHost(xorPath),
            encodedParam: key,
            decodedPath: xorPath,
            encoding: 'xor',
            originalUrl: requestUrl,
          };
        }
      } catch { continue; }
    }
  } catch { /* invalid URL */ }
  return null;
}

/**
 * Stape Custom Loader v2.1: Base64 + XOR, key = first 8 chars of the reversed file
 * name (/cgv6gbmcmkad.js -> "dakmcmbg"). Plaintext is only the query ("id=GTM-...&v=2.1&dn=..."),
 * so the loader path is rebuilt from the ID prefix. Rule derived from two live loaders.
 */
export function decodeStapeXorLoader(bytes, pathname) {
  const file = (pathname.match(/\/([^/]+)\.js$/) || [])[1];
  if (!file || file.length < 8) return null;
  const xorKey = [...file].reverse().join('').slice(0, 8);
  const plain = Buffer.from(bytes.map((b, i) => b ^ xorKey.charCodeAt(i % 8))).toString('utf-8');
  const m = plain.match(/^id=((GTM|G|GT|AW|DC)-[A-Z0-9]+)(&|$)/i);
  if (!m) return null;
  return (m[2].toUpperCase() === 'GTM' ? '/gtm.js?' : '/gtag/js?') + plain;
}

/**
 * Processes all requests, decodes Stape transports, extracts IDs.
 * Returns { transports, decodedRequests } where each decodedRequest carries both
 * the real first-party transport host (stapeHost) and a synthetic URL rebuilt on
 * the canonical Google host, so existing detection/classification functions match
 * the host-bound vendor patterns.
 */
export function extractStapeFindings(fullRequests) {
  const transports = [];
  const decodedRequests = [];
  const seenHosts = new Set();

  for (const req of fullRequests) {
    const stape = tryDecodeStapeTransport(req.url);
    if (!stape) continue;

    if (!seenHosts.has(stape.host)) {
      seenHosts.add(stape.host);
      transports.push({
        host: stape.host,
        type: stape.encoding === 'xor' ? 'Stape Custom Loader (XOR)' : 'Stape Custom Loader',
        encoding: stape.encoding,
      });
    }

    try {
      const syntheticUrl = 'https://' + stape.googleHost + stape.decodedPath;
      decodedRequests.push({
        stapeHost: stape.host,
        googleHost: stape.googleHost,
        decodedPath: stape.decodedPath,
        syntheticUrl,
      });
    } catch { /* malformed decoded path */ }
  }

  return { transports, decodedRequests };
}

/**
 * Classifies Stape-tunneled requests against the vendor library.
 * Returns matchRequest-style objects (known vendors only), tagged with the real
 * transport host and an 'sst-tunnel' direction.
 */
export function extractStapeMatches(fullRequests, siteHost) {
  const { decodedRequests } = extractStapeFindings(fullRequests);
  const matches = [];
  for (const d of decodedRequests) {
    const m = matchRequest(d.syntheticUrl, siteHost);
    if (m && m.key) {
      matches.push({ ...m, direction: 'sst-tunnel', hostname: d.stapeHost });
    }
  }
  return matches;
}

// ── TAGGRS Custom Loader Detection (Fingerprint only, KEIN Decrypt) ───────────
//
// Portiert aus der tracking-auditor-extension (lib/taggrs.js), aber bewusst nur
// der key-freie Erkennungsteil. TAGGRS ist eine Stape-Alternative, die den echten
// GTM/gtag-Request AES-256-GCM-verschluesselt tunnelt -- im Netzwerk steht nur ein
// opaker Envelope `${ivHex}:${ctHex}`. Der Schluessel liegt im Loader-JS; den
// lesen wir hier absichtlich NICHT aus. Wir melden also die EXISTENZ des
// getunnelten Trackings, koennen aber keine Detail-Parameter (Events, IDs,
// Consent Mode) aufloesen -- das weist der Report explizit aus.
//
// Zwei Transporte (beide vom Loader als `${ivHex}:${ctHex}` emittiert):
//   POST-Envelope : body = {"m":<method>,"u":<enc rel-url>,"b":<enc body>?}
//   GET-Proxy     : url  = <proxyBase>/<clientId>?p=<enc rel-url>

const TAGGRS_BLOB_RE = /^([0-9a-f]{24}):([0-9a-f]{32,})$/i; // ivHex(12B):ctHex(>=16B GCM-Tag)

function splitTaggrsBlob(s) {
  if (typeof s !== 'string') return null;
  const m = s.match(TAGGRS_BLOB_RE);
  return m ? { iv: m[1], ct: m[2] } : null;
}

function taggrsBodyText(postData) {
  if (typeof postData === 'string') return postData;
  return postData && typeof postData.text === 'string' ? postData.text : null;
}

/**
 * Recognise a TAGGRS envelope WITHOUT the key.
 * Returns { method, host, clientId, hasBody } or null.
 */
export function parseTaggrsEnvelope(url, postData) {
  let host = '', pathname = '';
  try { const u = new URL(url); host = u.hostname; pathname = u.pathname; }
  catch { return null; }
  const clientId = (pathname.match(/^\/([a-z0-9]+)/i) || [])[1] || null;

  // POST-Envelope {"m","u","b"?}
  const bt = taggrsBodyText(postData);
  if (bt) {
    let obj = null;
    try { obj = JSON.parse(bt); } catch { obj = null; }
    if (obj && typeof obj === 'object' && typeof obj.u === 'string' && splitTaggrsBlob(obj.u)) {
      return { method: obj.m || 'POST', host, clientId, hasBody: !!splitTaggrsBlob(obj.b) };
    }
  }
  // GET ?p=<iv>:<ct>
  try {
    if (splitTaggrsBlob(new URL(url).searchParams.get('p'))) {
      return { method: 'GET', host, clientId, hasBody: false };
    }
  } catch { /* unparseable */ }
  return null;
}

/**
 * Collect TAGGRS transport hosts from all requests (one entry per host).
 * fullRequests: [{url, method, postData}].
 */
export function extractTaggrsTransports(fullRequests) {
  const transports = [];
  const seen = new Set();
  for (const req of fullRequests) {
    const env = parseTaggrsEnvelope(req.url, req.postData);
    if (!env || seen.has(env.host)) continue;
    seen.add(env.host);
    transports.push({ host: env.host, clientId: env.clientId, type: 'TAGGRS Custom Loader' });
  }
  return transports;
}

// ── Stape Data Client (Format-Hinweis, kein Dienst) ───────────────────────────
// Erkennung in pii-lib/stapedata.js (Kopie aus der Extension).

/** One entry per host+path with the event names seen. fullRequests: [{url, postData}]. */
export function extractDataClientTransports(fullRequests) {
  const byKey = new Map();
  for (const req of fullRequests) {
    const d = parseStapeDataClient(req.url, req.postData);
    if (!d) continue;
    const key = d.host + d.path;
    if (!byKey.has(key)) byKey.set(key, { host: d.host, path: d.path, events: [] });
    const t = byKey.get(key);
    if (!t.events.includes(d.event)) t.events.push(d.event);
  }
  return [...byKey.values()];
}

// ── SST Detection ─────────────────────────────────────────────────────────────

/**
 * Detect SST setups from raw request URLs.
 * Scans for GTM/gtag loaders on any host and GA4 first-party collect endpoints.
 */
export function detectSSTFromUrls(requestUrls, siteHost) {
  const siteDomain = getSiteDomain(siteHost);
  const loaders = [];
  const collectEndpoints = [];
  const containers = new Set();
  const measurementIds = new Set();
  const seenLoaders = new Set();
  const seenCollects = new Set();

  for (const reqUrl of requestUrls) {
    let u;
    try { u = new URL(reqUrl); } catch { continue; }

    const host = u.hostname;
    const path = u.pathname;
    const isFirstParty = getSiteDomain(reqUrl) === siteDomain;
    const isStandardHost = host === 'www.googletagmanager.com' || host === 'googletagmanager.com';

    // GTM Loader: /gtm.js with id=GTM-XXX
    if (path.endsWith('/gtm.js') || path.includes('/gtm.js')) {
      const id = u.searchParams.get('id');
      if (id && /^GTM-[A-Z0-9]+$/i.test(id)) {
        const key = `gtm|${host}|${id}`;
        if (!seenLoaders.has(key)) {
          seenLoaders.add(key);
          containers.add(id.toUpperCase());
          loaders.push({ type: 'GTM', host, path: path + u.search, id, isStandard: isStandardHost, isFirstParty });
        }
      }
    }

    // gtag Loader: /gtag/js with known id prefix
    if (path.includes('/gtag/js')) {
      const id = u.searchParams.get('id');
      if (id && /^(G|AW|GT|DC)-[A-Z0-9]+$/i.test(id)) {
        const key = `gtag|${host}|${id}`;
        if (!seenLoaders.has(key)) {
          seenLoaders.add(key);
          if (/^G-/i.test(id)) measurementIds.add(id.toUpperCase());
          loaders.push({ type: 'gtag', host, path: path + u.search, id, isStandard: isStandardHost, isFirstParty });
        }
      }
    }

    // Auch bei direkten Hits an Google: Die ID gehoert zum Setup, egal wohin gesendet wird.
    if (isGa4CollectUrl(reqUrl)) measurementIds.add(u.searchParams.get('tid').toUpperCase());

    // GA4 First-Party Collect: same-domain /g/collect or /collect with v=2 + tid=G-XXX
    if (isFirstParty && (path.includes('/g/collect') || path.includes('/collect'))) {
      const tid = u.searchParams.get('tid');
      const v = u.searchParams.get('v');
      if (tid && /^G-[A-Z0-9]+$/i.test(tid) && v === '2') {
        const key = `${host}|${tid}`;
        if (!seenCollects.has(key)) {
          seenCollects.add(key);
          measurementIds.add(tid.toUpperCase());
          collectEndpoints.push({ host, path, tid });
        }
      }
    }
  }

  return { containers, measurementIds, loaders, collectEndpoints };
}

/**
 * SST detection for Stape-decoded requests. The synthetic URLs sit on the Google host,
 * so their loaders would read as "Standard" -- host and flags come from the real transport.
 */
export function detectSSTFromStape(decodedRequests, siteHost) {
  const out = detectSSTFromUrls([], siteHost);
  const siteDomain = getSiteDomain(siteHost);
  const seen = new Set();
  for (const d of decodedRequests) {
    const r = detectSSTFromUrls([d.syntheticUrl], siteHost);
    for (const id of r.containers) out.containers.add(id);
    for (const id of r.measurementIds) out.measurementIds.add(id);
    // Ein getunnelter GA4-Hit macht den Tunnel-Host zum Collect-Endpunkt.
    if (isGa4CollectUrl(d.syntheticUrl)) {
      const tid = new URL(d.syntheticUrl).searchParams.get('tid');
      if (!out.collectEndpoints.some(e => e.host === d.stapeHost && e.tid === tid)) {
        out.collectEndpoints.push({ host: d.stapeHost, path: '/g/collect (Tunnel)', tid });
      }
    }
    for (const l of r.loaders) {
      const key = `${l.type}|${d.stapeHost}|${l.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.loaders.push({
        ...l, host: d.stapeHost, isStandard: false,
        isFirstParty: getSiteDomain('https://' + d.stapeHost) === siteDomain,
      });
    }
  }
  return out;
}

/**
 * Merge SST results from multiple phases (deduplicated).
 */
export function mergeSST(...sstResults) {
  const containers = new Set();
  const measurementIds = new Set();
  const loaderMap = new Map();
  const collectMap = new Map();

  for (const r of sstResults) {
    if (!r) continue;
    for (const c of r.containers) containers.add(c);
    for (const m of r.measurementIds) measurementIds.add(m);
    for (const l of r.loaders) {
      const key = `${l.type}|${l.host}|${l.id}`;
      if (!loaderMap.has(key)) loaderMap.set(key, l);
    }
    for (const e of r.collectEndpoints) {
      const key = `${e.host}|${e.tid}`;
      if (!collectMap.has(key)) collectMap.set(key, e);
    }
  }

  return {
    containers,
    measurementIds,
    loaders: [...loaderMap.values()],
    collectEndpoints: [...collectMap.values()],
    customLoaders: [],
  };
}

// ── Consent Mode ──────────────────────────────────────────────────────────────

/**
 * Microsoft UET consent per hit: asc=D (ad_storage denied) / asc=G. Only the
 * /action and /actionp hits count -- bat.js and /p/ are loads and config fetches.
 * A hit without asc stays in the list as '-', so it can't pass as "denied".
 */
export function extractUetConsentParams(requests) {
  const params = [];
  for (const reqUrl of requests) {
    let u;
    try { u = new URL(reqUrl); } catch { continue; }
    if (!/^bat\.bing\.(com|net)$/.test(u.hostname) || !/^\/actionp?\//.test(u.pathname)) continue;
    params.push({
      url: truncate(reqUrl, 120),
      asc: u.searchParams.get('asc') || '-',
      event: u.searchParams.get('evt') || null,
      src: u.searchParams.get('src') || null,
    });
  }
  return params;
}

const GOOGLE_DOMAINS = Object.values(VENDORS)
  .filter(v => v.vendor === 'Google')
  .flatMap(v => v.domains || []);

/**
 * Extract Consent Mode parameters (gcs, gcd) from Google request URLs.
 * Covers both vendor-library Google domains and generic www.google.<tld>
 * endpoints used by Advanced Consent Mode (en=consent_update pings).
 */
export function extractConsentModeParams(requests) {
  const params = [];
  for (const reqUrl of requests) {
    const hostname = getHostname(reqUrl);
    if (!hostname) continue;

    const isVendorGoogle = GOOGLE_DOMAINS.some(d =>
      hostname === d || hostname.endsWith('.' + d)
    );
    // Advanced Consent Mode consent_update pings go to www.google.<tld>/ccm/collect
    const isGoogleConsentEndpoint = /^www\.google\.[a-z.]{2,}$/.test(hostname);
    if (!isVendorGoogle && !isGoogleConsentEndpoint && !isGa4CollectUrl(reqUrl)) continue;

    try {
      const u = new URL(reqUrl);
      const gcs = u.searchParams.get('gcs');
      const gcd = u.searchParams.get('gcd');
      if (gcs || gcd) {
        const en = u.searchParams.get('en');
        params.push({
          url: truncate(reqUrl, 120),
          gcs: gcs || '-',
          gcd: gcd || '-',
          event: en || null,
        });
      }
    } catch { /* ignore */ }
  }
  return params;
}

// ── Auswertung einer Request-Liste ────────────────────────────────────────────

/** Adblocker-Probe mancher Loader: fragt nur, ob Google erreichbar ist, und misst nichts. */
const isAdblockProbe = (url) => /[?&]a=adblocker_check(&|$)/.test(url);

/**
 * Tracker, Consent-Signale und Server-Side-Befunde einer Liste von Requests, direkt und
 * getunnelt. Einzige Stelle, an der die Einzelerkennungen zusammenlaufen: Wer nur einen
 * Teil davon aufruft, uebersieht Tunnel.
 *
 * Von der CSP blockierte Requests (`blocked`) haben den Browser nie verlassen und zaehlen
 * nicht als Tracking, ebenso Adblocker-Proben.
 *
 * @param {object[]} requests - [{ url, postData, blocked? }]
 * @param {string} siteUrl
 * @param {{decodeTunnels?: boolean}} options - false: getunnelte Hits nicht auswerten
 * @returns {{ sent, thirdParty, trackers, consentMode, uetConsent, sst, stape, taggrs, dataClient }}
 */
export function analyzeRequests(requests, siteUrl, { decodeTunnels = true } = {}) {
  const sent = requests.filter(r => !r.blocked && !isAdblockProbe(r.url));
  const urls = sent.map(r => r.url);
  const thirdParty = urls.map(u => matchRequest(u, siteUrl)).filter(Boolean);
  const stape = decodeTunnels ? extractStapeFindings(sent) : { transports: [], decodedRequests: [] };

  // In der Reihenfolge der Requests: Welcher Consent-Zustand zuerst kam, ist Teil des Befunds.
  const consentMode = sent.flatMap(r => {
    const tunnel = decodeTunnels ? extractStapeFindings([r]).decodedRequests[0] : null;
    if (!tunnel) return extractConsentModeParams([r.url]);
    return extractConsentModeParams([tunnel.syntheticUrl])
      .map(p => ({ ...p, url: truncate(`${tunnel.stapeHost} (Tunnel) ${tunnel.decodedPath}`, 120) }));
  });

  return {
    sent,
    thirdParty,
    trackers: deduplicateMatches([
      ...thirdParty,
      ...(decodeTunnels ? extractStapeMatches(sent, siteUrl) : []),
      ...extractFirstPartyCollectMatches(sent, siteUrl),
    ]),
    consentMode,
    uetConsent: extractUetConsentParams(urls),
    sst: mergeSST(detectSSTFromUrls(urls, siteUrl), detectSSTFromStape(stape.decodedRequests, siteUrl)),
    stape,
    taggrs: decodeTunnels ? extractTaggrsTransports(sent) : [],
    dataClient: decodeTunnels ? extractDataClientTransports(sent) : [],
  };
}
