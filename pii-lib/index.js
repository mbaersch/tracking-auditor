// ── PII/Event-Parser Dispatcher ─────────────────────────────────────────────
//
// VENDORED SNAPSHOT der Per-Vendor-Parser aus der separaten Tracking-Auditor-
// Browser-Extension (eigenes Repo). ALLE Dateien in diesem Verzeichnis ausser
// diesem index.js sind eine VERBATIM-Kopie und duerfen hier NICHT editiert
// werden -- bei Aenderungen in der Extension neu kopieren.
//
// Jeder Parser gibt fuer einen passenden Request einen normalisierten Record mit
//   .provider, .identifiers {email,phone,name,address}, .userData, .transport,
//   .consent und Event-Infos zurueck -- oder null.

import { parseGa4Request } from './ga4.js';
import { parseMetaRequest } from './meta.js';
import { parseUetRequest } from './uet.js';
import { parseTiktokRequest } from './tiktok.js';
import { parsePinterestRequest } from './pinterest.js';
import { parseGoogleAdsRequest } from './googleads.js';
import { parseFloodlightRequest } from './floodlight.js';
import { parseLinkedInRequest, isLinkedInWaRequest, parseLinkedInWaRequest } from './linkedin.js';
import { parseRedditRequest } from './reddit.js';
import { parseSnapchatRequest } from './snapchat.js';
import { parseHubspotRequest } from './hubspot.js';
import { parseCriteoRequest } from './criteo.js';
import { parseTaboolaRequest } from './taboola.js';
import { parseOutbrainRequest } from './outbrain.js';
import { parseAwinRequest } from './awin.js';
import { parseOpenAiRequest } from './openai.js';
import { parseSeznamRequest } from './seznam.js';
import { parseJentisRequest } from './jentis.js';

// Reihenfolge wie im Extension-Panel -- sie ist Teil der Klassifikation, nicht
// Kosmetik: GA4 steht vor Google Ads (GA4 beansprucht nur /g/collect, Ads die
// ccm/collect- und Conversion-Endpunkte), Floodlight direkt hinter Ads (gleiche
// DoubleClick-Infrastruktur, eigener Endpunkt).
export const PARSERS = [
  { id: 'ga4', parse: parseGa4Request },
  { id: 'meta', parse: parseMetaRequest },
  { id: 'uet', parse: parseUetRequest },
  { id: 'tiktok', parse: parseTiktokRequest },
  { id: 'pinterest', parse: parsePinterestRequest },
  { id: 'googleads', parse: parseGoogleAdsRequest },
  { id: 'floodlight', parse: parseFloodlightRequest },
  { id: 'linkedin', parse: parseLinkedInRequest },
  { id: 'reddit', parse: parseRedditRequest },
  { id: 'snapchat', parse: parseSnapchatRequest },
  { id: 'hubspot', parse: parseHubspotRequest },
  { id: 'criteo', parse: parseCriteoRequest },
  { id: 'taboola', parse: parseTaboolaRequest },
  { id: 'outbrain', parse: parseOutbrainRequest },
  { id: 'awin', parse: parseAwinRequest },
  { id: 'openai', parse: parseOpenAiRequest },
  { id: 'seznam', parse: parseSeznamRequest },
  // Erkennung am Body, nicht an der URL (zufaellige Subdomain je Instanz); ein Record
  // je Event- bzw. Consent-Dokument.
  { id: 'jentis', parse: parseJentisRequest },
];

// Anzeigename je Provider (fuer Report/Snapshot).
export const PROVIDER_LABEL = {
  ga4: 'Google Analytics 4',
  meta: 'Meta Pixel',
  uet: 'Microsoft UET (Bing Ads)',
  tiktok: 'TikTok Pixel',
  pinterest: 'Pinterest Tag',
  googleads: 'Google Ads',
  floodlight: 'Floodlight',
  linkedin: 'LinkedIn Insight Tag',
  reddit: 'Reddit Pixel',
  snapchat: 'Snapchat Pixel',
  hubspot: 'HubSpot',
  criteo: 'Criteo',
  taboola: 'Taboola Pixel',
  outbrain: 'Outbrain Pixel',
  awin: 'Awin Affiliate',
  openai: 'OpenAI Pixel',
  seznam: 'Seznam Event Measurement (SEM)',
  jentis: 'JENTIS',
};

// Erster passender Parser gewinnt.
// Rueckgabe ist IMMER eine Liste: ein Request kann mehrere Events tragen (OpenAI
// batcht mehrere Events in einen POST), und ein Parser darf deshalb ein Array
// liefern. Nie auf das erste Element verkuerzen -- das unterschlaegt den Rest.
//
// pageUrl ist die URL der auditierten Seite. GA4, Meta, Google Ads und UET
// erkennen damit First-Party-Transporte per eTLD+1-Vergleich; OHNE sie kann kein
// Request als 'first-party' klassifiziert werden. Die uebrigen Parser ignorieren
// den Parameter.
export function parseRequests(url, postData, pageUrl) {
  for (const p of PARSERS) {
    let rec = null;
    try { rec = p.parse(url, postData, pageUrl); } catch { rec = null; }
    if (!rec) continue;
    return Array.isArray(rec) ? rec : [rec];
  }
  return [];
}

// Wie parseRequests, plus die asynchronen Seitenpfade der Extension: LinkedIn /wa
// (base64, ggf. gzip) traegt als einziger LinkedIn-Request den gehashten Nutzer (hem).
export async function parseRequestsAsync(url, postData, pageUrl) {
  const recs = parseRequests(url, postData, pageUrl);
  if (recs.length || !isLinkedInWaRequest(url)) return recs;
  const rec = await parseLinkedInWaRequest(url, postData);
  return rec ? [rec] : [];
}

// Normalisiert die PII-Praesenz eines Records in eine stabile, delta-freundliche Form.
// Wir weisen die EXISTENZ der Felder nach (nicht die Werte).
export function piiFromRecord(rec) {
  const ids = rec.identifiers || {};
  const fields = {
    email: !!ids.email,
    phone: !!ids.phone,
    name: !!ids.name,
    address: !!ids.address,
  };
  const any = fields.email || fields.phone || fields.name || fields.address;
  return { fields, any, ...hashState(rec) };
}

// Felder, die ein Dienst gehasht erwartet. Ort, Region, PLZ und Land gehen auch bei
// korrektem Setup im Klartext raus und zaehlen deshalb nicht.
const HASH_BUCKETS = new Set(['email', 'phone', 'name', 'firstName', 'lastName', 'street']);

// Hash-Zustand der Identifier eines Records. GA4 fuehrt user_data und den em-Token in
// piiFields zusammen, alle anderen Parser tragen dieselbe Feldform in userData.
// Reine Masken (Meta cud/ncud) sind weder Hash noch Klartext; `plain` meldet Klartext neben einer Maske.
function hashState(rec) {
  const state = { hashed: false, plain: false, emailHashed: false };
  for (const f of Object.values(rec.piiFields || rec.userData || {})) {
    if (!f || typeof f !== 'object' || !HASH_BUCKETS.has(f.bucket)) continue;
    if (f.hashed) {
      state.hashed = true;
      if (f.bucket === 'email') state.emailHashed = true;
    } else if (f.plain || (!f.mask && !f.normalizedMask)) {
      state.plain = true;
    }
  }
  return state;
}

/** Text zum Hash-Zustand; null, wenn er sich aus dem Request nicht ablesen laesst. */
export function hashLabel({ hashed, plain }) {
  if (hashed && plain) return 'teils Klartext';
  if (plain) return 'Klartext';
  return hashed ? 'gehasht' : null;
}

// Best-effort Eventname ueber alle Provider hinweg.
export function eventName(rec) {
  return rec.event || rec.en || rec.ev || rec.eventName || null;
}

// Best-effort Konto-/Tag-ID.
export function accountId(rec) {
  return rec.accountId || rec.tid || rec.id || rec.ti || rec.code || rec.convId || rec.pixelId || rec.pid || rec.semId
    || (rec.provider === 'jentis' ? rec.account : null) || null;
}
