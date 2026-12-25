// ── lib/page-data.js ─────────────────────────────────────────────────────────

/**
 * Kopie eines dataLayer-Eintrags, die sich immer als JSON uebertragen laesst: mit Obergrenzen
 * und ohne Zirkelbezuege. Laeuft im Browser und darf deshalb nichts von aussen verwenden.
 */
export function safeCopy(root) {
  const MAX_DEPTH = 15, MAX_TEXT = 5000, MAX_LIST = 1000;
  let budget = 20000;
  const path = [];
  const copy = (value) => {
    if (typeof value === 'string') return value.length > MAX_TEXT ? `${value.slice(0, MAX_TEXT)}... (${value.length} Zeichen)` : value;
    if (typeof value === 'bigint') return String(value);
    if (typeof value === 'number' || typeof value === 'boolean' || value === null) return value;
    if (typeof value !== 'object') return undefined;
    if (value instanceof Node || value === value.window) return '[DOM-Objekt]';
    if (value instanceof Date) return isNaN(value) ? null : value.toISOString();
    if (path.includes(value)) return '[Zirkelbezug]';
    if (path.length >= MAX_DEPTH || --budget < 0) return '[gekuerzt]';
    path.push(value);
    const keys = Object.keys(value);
    const out = Array.isArray(value) ? [] : {};
    for (const key of keys.slice(0, MAX_LIST)) {
      let item;
      try { item = copy(value[key]); } catch { item = '[nicht lesbar]'; }
      if (Array.isArray(out)) out.push(item ?? null);
      else if (item !== undefined) Object.defineProperty(out, key, { value: item, enumerable: true });
    }
    if (keys.length > MAX_LIST) {
      const note = `[${keys.length - MAX_LIST} weitere gekuerzt]`;
      if (Array.isArray(out)) out.push(note); else out['...'] = note;
    }
    path.pop();
    return out;
  };
  return copy(root);
}

/** Ausdruck fuer page.evaluate(): Aufruf von fn(safeCopy, arg). Als Text, damit er trotz CSP laeuft. */
export const withSafeCopy = (fn, arg) => `(${fn})(${safeCopy}, ${JSON.stringify(arg) ?? 'undefined'})`;
