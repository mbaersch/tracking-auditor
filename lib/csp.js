// ── lib/csp.js ───────────────────────────────────────────────────────────────
//
// Verdichtet CSP-Verstoesse (securitypolicyviolation) auf das, was die Policy wirklich
// blockiert hat, und ordnet sie den bekannten Trackern zu.

import { matchRequest } from './tracking-classify.js';

const isUrl = (uri) => /^(https?|wss?):/i.test(uri);

/**
 * @param {object[]} violations - { blockedURI, effectiveDirective, disposition }
 * @param {string} siteUrl
 * @returns {object[]} je Ressource und Direktive ein Eintrag: { ..., tracker: {key, product}|null }
 */
export function blockedByCSP(violations, siteUrl) {
  const result = new Map();
  for (const v of violations) {
    if (v.disposition === 'report') continue; // Report-Only meldet nur, blockiert aber nichts
    // Inline-Styles: betreffen kein Tracking und treffen auch die Overlays des Auditors.
    if (!isUrl(v.blockedURI) && v.effectiveDirective.startsWith('style-src')) continue;
    // Ohne Query: Zufallswerte (random=, _=) wuerden sonst jeden Versuch einzeln listen.
    const key = `${v.blockedURI.split('?')[0]}|${v.effectiveDirective}`;
    if (result.has(key)) continue;
    const match = isUrl(v.blockedURI) ? matchRequest(v.blockedURI, siteUrl) : null;
    result.set(key, { ...v, tracker: match?.key ? { key: match.key, product: match.product } : null });
  }
  return [...result.values()];
}

/** Produktnamen der blockierten Tracker, ohne Doppelte. */
export function blockedTrackers(blocked) {
  return [...new Set(blocked.filter(v => v.tracker).map(v => v.tracker.product))];
}
