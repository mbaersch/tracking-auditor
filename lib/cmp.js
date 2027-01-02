// Suche und Auswertung der Eintraege aus cmp-library.json, gemeinsam fuer audit.js und learn.js.
import { visibleFrames, findVisible, frameChain } from './frames.js';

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

/** Schluessel, unter dem eine CMP dieses Namens neu angelegt wird. */
export const cmpKey = (name) => name.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');

/** Vorhandener Schluessel zu einem Schluessel oder Anzeigenamen, sonst null. */
export function findCMPKey(library, nameOrKey) {
  const key = cmpKey(nameOrKey);
  if (Object.hasOwn(library, key)) return key;
  const name = nameOrKey.trim().toLowerCase();
  return Object.keys(library).find(k => library[k].name.toLowerCase() === name) ?? null;
}

const DEFAULT_PRIORITY = 3;
const rank = { true: 0, null: 1, false: 2 };

/**
 * Eintraege, deren Accept-Button auf der Seite oder in einem iframe sichtbar ist, die beste Zuordnung zuerst.
 * `confirmed`: true, wenn ein detect-Selektor trifft, false, wenn keiner trifft, null ohne detect.
 * Bei einem Button im iframe zaehlen detect-Treffer in diesem iframe und den Dokumenten darum; ohne
 * detect bleibt er unbestaetigt (false), denn iframes enthalten auch Anzeigen und fremde Widgets.
 * Bei gleicher Sicherheit entscheidet `priority` (1 = haeufig, 9 = Auffangeintrag).
 */
export async function scanCMPs(page, library) {
  const frames = await visibleFrames(page);
  const found = await Promise.all(Object.entries(library).map(async ([key, entry]) => {
    const hit = await findVisible(page, entry.accept, frames);
    if (!hit) return null;
    const around = frameChain(hit.frame);
    const hits = await Promise.all((entry.detect ?? []).flatMap(s => around.map(f => f.locator(s).count().catch(() => 0))));
    const unknown = around.length > 1 ? false : null;
    return { key, ...entry, confirmed: hits.length ? hits.some(Boolean) : unknown };
  }));
  return found.filter(Boolean).sort((a, b) =>
    rank[a.confirmed] - rank[b.confirmed] || (a.priority ?? DEFAULT_PRIORITY) - (b.priority ?? DEFAULT_PRIORITY));
}

/**
 * CMP fuer den automatischen Klick. Ein Accept-Selektor allein reicht nicht, wenn der Eintrag
 * detect-Selektoren hat: Klassen wie .accept-all gibt es auch ausserhalb dieser CMP.
 */
export function pickCMP(matches) {
  return matches.find(m => m.confirmed !== false) ?? null;
}
