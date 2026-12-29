// Seznam Event Measurement (SEM) detection & parsing — pure functions, no DOM /
// chrome APIs, so they run in the panel and under `node --test`.
//
// SEM is the conversion / retargeting tag of the Czech search engine Seznam
// (Sklik ads). The library loads from l.seznam.cz/sul.js?id=<24-character SEM id>
// and sends every event as its own POST with a JSON body:
//
//   POST https://sem.seznam.cz/rtgconv
//   body (JSON):
//     { api: { name, version }, schema_version,
//       user_ids: { ids: { udid, sid, _version }, user_data: { … } },
//       consent_mode: { ad_storage, ad_user_data, ad_personalization,
//                       analytics_storage, functionality_storage },
//       event_name, event_type, event_time, event_url,
//       event_data: { sem_id, value, currency, order_id, contents: [ … ], … },
//       pvid }
//
// Field names were checked against requests sent by sul.js (SEM FE 2.29.5) from
// a test page: PageView, ViewContent, AddToCart, InitiateCheckout, Purchase,
// Lead, Search and SpentTime.
//   - `event_data` is the object the site passed to SEM('track', name, data)
//     plus `sem_id`. Values keep their type (numbers stay numbers).
//   - `user_ids.user_data` carries the fields of
//     SEM('updateUserData', { em, ph, fn, ln }) under the same keys, hashed with
//     SHA-256 by the library. The hash form shown is still read off each value's
//     shape, so a plaintext value would show as "not hashed".
//   - SpentTime is sent by the library on its own, not by the site.
//
// The loader (l.seznam.cz/sul.js) and Seznam's other hosts are not events and
// are never claimed. No first-party / proxied transport is handled: none is
// known for SEM.

import { extractParams, hashAlgo, piiField } from './params.js';

// ---------------------------------------------------------------------------
// Detection
// ---------------------------------------------------------------------------

export function isSeznamSemHost(host) {
  return (host || '').toLowerCase() === 'sem.seznam.cz';
}

const EVENTS_PATH = '/rtgconv';

// ---------------------------------------------------------------------------
// User data
// ---------------------------------------------------------------------------

// Wire key → identifier bucket + label. Keys are the ones updateUserData takes;
// anything else is listed under its own name.
const USER_KEYS = {
  em: ['email', 'Email'],
  ph: ['phone', 'Phone'],
  fn: ['firstName', 'First name'],
  ln: ['lastName', 'Last name'],
};

// Flatten `user_ids.user_data` into the panel's flat PII map. A value may be a
// single string or a list; an empty one is not user data.
export function flattenUserData(userData) {
  if (!userData || typeof userData !== 'object' || Array.isArray(userData)) return null;
  const out = {};
  for (const [key, raw] of Object.entries(userData)) {
    if (raw == null || raw === '' || (typeof raw === 'object' && !Array.isArray(raw))) continue;
    const list = Array.isArray(raw) ? raw.filter((v) => v != null && v !== '' && typeof v !== 'object') : null;
    if (list && !list.length) continue;
    const [bucket, label] = USER_KEYS[key] || [null, key];
    // Plaintext in any slot wins over a hash in another one.
    const shown = list ? (list.find((v) => !hashAlgo(String(v))) ?? list[0]) : raw;
    const field = piiField(bucket, label, String(shown));
    if (list && list.length > 1) field.list = list;
    out[key] = field;
  }
  return Object.keys(out).length ? out : null;
}

export function summarizeIdentifiers(userData) {
  let email = 0, phone = 0, firstName = 0, lastName = 0;
  for (const f of Object.values(userData || {})) {
    const n = f.list ? f.list.length : 1;
    if (f.bucket === 'email') email += n;
    else if (f.bucket === 'phone') phone += n;
    else if (f.bucket === 'firstName') firstName += n;
    else if (f.bucket === 'lastName') lastName += n;
  }
  return { email, phone, name: Math.max(firstName, lastName), address: 0 };   // name ≈ persons
}

// ---------------------------------------------------------------------------
// Consent / contents
// ---------------------------------------------------------------------------

// consent_mode carries the five Google Consent Mode purposes by their full
// names, as the strings "granted" / "denied". Read as sent, nothing inferred.
const CONSENT_KEYS = {
  ad_storage: 'adStorage',
  ad_user_data: 'adUserData',
  ad_personalization: 'adPersonalization',
  analytics_storage: 'analyticsStorage',
  functionality_storage: 'functionalityStorage',
};

export function readConsentMode(cm) {
  if (!cm || typeof cm !== 'object') return null;
  const out = {};
  for (const [wire, key] of Object.entries(CONSENT_KEYS)) {
    if (cm[wire] != null && cm[wire] !== '') out[key] = String(cm[wire]);
  }
  return Object.keys(out).length ? out : null;
}

function str(v) {
  return v != null && v !== '' ? String(v) : null;
}

function parseContents(list) {
  const items = Array.isArray(list) ? list.filter((c) => c && typeof c === 'object' && !Array.isArray(c)) : [];
  if (!items.length) return null;
  return items.map((c) => ({
    id: str(c.id),
    name: str(c.content_name),
    category: str(c.content_category),
    quantity: str(c.quantity),
    unitPrice: str(c.unit_price),
  }));
}

// ---------------------------------------------------------------------------
// Full parse
// ---------------------------------------------------------------------------

export function parseSeznamRequest(url, postData) {
  let host = '', pathname = '';
  try { const u = new URL(url); host = u.host; pathname = u.pathname; }
  catch (e) { return null; }

  if (!isSeznamSemHost(host) || pathname !== EVENTS_PATH) return null;

  const { queryParams, bodyParams, bodyJson } = extractParams(url, postData);
  const body = bodyJson && typeof bodyJson === 'object' ? bodyJson : null;
  if (!body || body.event_name == null || body.event_name === '') return null;

  const data = body.event_data && typeof body.event_data === 'object' && !Array.isArray(body.event_data)
    ? body.event_data : {};
  const userIds = body.user_ids && typeof body.user_ids === 'object' ? body.user_ids : {};
  const ids = userIds.ids && typeof userIds.ids === 'object' ? userIds.ids : {};
  const userData = flattenUserData(userIds.user_data);

  const currency = str(data.currency);
  const value = str(data.value);
  const revenue = value != null ? { value, currency: currency ? currency.toUpperCase() : null } : null;
  const contents = parseContents(data.contents);

  // Fields with their own row or pill; the rest is listed verbatim in the
  // detail, so nothing the request carried is hidden.
  const shownKeys = new Set(['sem_id', 'value', 'order_id']);
  if (revenue) shownKeys.add('currency');
  if (contents) shownKeys.add('contents');
  const otherData = {};
  for (const [k, v] of Object.entries(data)) {
    if (shownKeys.has(k) || v == null || v === '') continue;
    otherData[k] = typeof v === 'object' ? JSON.stringify(v) : String(v);
  }

  const api = body.api && typeof body.api === 'object' ? body.api : {};

  return {
    provider: 'seznam',
    transport: 'standard',
    host,
    pathname,
    effectiveUrl: url,
    effectivePath: pathname,
    method: 'POST',
    semId: str(data.sem_id),
    event: String(body.event_name),
    eventType: str(body.event_type),
    timestamp: typeof body.event_time === 'number' ? body.event_time : null,
    pageUrl: str(body.event_url),
    pageViewId: str(body.pvid),
    schemaVersion: str(body.schema_version),
    library: [str(api.name), str(api.version)].filter(Boolean).join(' ') || null,
    deviceId: str(ids.udid),
    sid: str(ids.sid),
    revenue,
    orderId: str(data.order_id),
    contents,
    otherData: Object.keys(otherData).length ? otherData : null,
    consent: readConsentMode(body.consent_mode),
    flags: {
      ecommerce: !!contents,
      itemCount: contents ? contents.length : 0,
      userData: !!userData,
    },
    userData,
    identifiers: summarizeIdentifiers(userData),
    queryParams,
    bodyParams,
  };
}
