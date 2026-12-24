// Auswertung der Eintraege aus cmp-library.json, gemeinsam fuer audit.js und Tests.

/**
 * Wie der Reject-Durchlauf fuer eine CMP ablaeuft:
 *   'none'   -- die CMP bietet laut Bibliothek keine Ablehnung (acceptOnly), der Durchlauf entfaellt
 *   'auto'   -- eigener Reject-Selektor oder zweistufiger Weg (rejectSteps) bekannt
 *   'manual' -- keine CMP erkannt, kein Reject-Selektor oder derselbe wie fuer Accept:
 *               ein automatischer Klick koennte zustimmen statt abzulehnen
 */
export function rejectMode(cmp) {
  if (!cmp) return 'manual';
  if (cmp.acceptOnly) return 'none';
  return directRejectSelector(cmp) || cmp.rejectSteps?.length === 2 ? 'auto' : 'manual';
}

/** Reject-Selektor fuer den direkten Klick; null, wenn er fehlt oder dem Accept-Selektor entspricht. */
export function directRejectSelector(cmp) {
  return cmp.reject && cmp.reject !== cmp.accept ? cmp.reject : null;
}
