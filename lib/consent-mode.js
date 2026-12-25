// ── lib/consent-mode.js ──────────────────────────────────────────────────────
//
// Google Consent Mode vor und nach der Einwilligung: welcher Ping steht fuer welchen
// Zustand. Eingabe sind die Eintraege aus extractConsentModeParams.

import { parseGcs, parseGcd } from '../pii-lib/ga4.js';

const isGranted = (state) => state === 'granted';

/** Eintraege mit lesbarem gcs; consent_update-Pings kommen auch ohne. */
export const withGcs = (params) => (params || []).filter(p => parseGcs(p.gcs));

/** True, wenn der gcs beide Storage-Purposes erteilt. */
export function fullyGranted(gcs) {
  const state = parseGcs(gcs);
  return !!state && isGranted(state.adStorage) && isGranted(state.analyticsStorage);
}

/**
 * Der erste Ping nach dem Klick kann noch den alten Zustand tragen, deshalb steht fuer
 * "danach" bevorzugt ein Ping, der einen Purpose neu erteilt. consent_update-Pings ohne
 * gcs tragen den Zustand nur im gcd.
 * @returns {{pre: object|null, post: object|null, updated: boolean}}
 */
export function consentTransition(preParams, postParams) {
  const pre = withGcs(preParams)[0] || preParams?.[0] || null;
  const before = parseGcs(pre?.gcs);
  const update = (postParams || []).find(p => {
    const after = parseGcs(p.gcs);
    if (after) return ['adStorage', 'analyticsStorage'].some(k => isGranted(after[k]) && !isGranted(before?.[k]));
    return p.event === 'consent_update' && (parseGcd(p.gcd) || []).some(x => isGranted(x.state));
  });
  return { pre, post: update || withGcs(postParams).at(-1) || postParams?.[0] || null, updated: !!update };
}
