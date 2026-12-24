// ── lib/markdown.js ──────────────────────────────────────────────────────────
//
// Werte aus der Website sicher in einen Markdown-Report setzen: geschwaerzt (lib/redact.js),
// gekuerzt und so maskiert, dass sie weder Tabellen zerlegen noch HTML, Links oder Bilder
// einschleusen. Gilt auch, wenn ein KI-Assistent den Report liest.

import { redactText } from './redact.js';

const MAX_TEXT = 1000;
const shorten = (s, max) => s.length > max ? s.slice(0, max) + '...' : s;

/** Einzeiliger Text fuer Fliesstext, Tabellenzellen und `Code`. */
export function inline(value, max = MAX_TEXT) {
  return shorten(redactText(String(value ?? '')).replace(/[\s\p{Cc}\u2028\u2029]+/gu, ' '), max)
    .replace(/`/g, "'")
    .replace(/\|/g, '\\|')
    .replace(/\]\(/g, ']\\(')
    .replace(/<(?=[a-z/!?])/gi, '&lt;');
}

/** Codeblock, den sein Inhalt nicht vorzeitig schliessen kann. */
export function codeBlock(text, language = '') {
  const longest = Math.max(2, ...(text.match(/`+/g) || []).map(run => run.length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}${language}\n${text}\n${fence}\n`;
}

/**
 * Kopie einer Auswertung, in der alle Texte (auch Schluessel, in Maps und Sets) mit inline()
 * maskiert sind. Felder in `skip` bleiben im Original und muessen einzeln maskiert werden.
 */
export function inlineAll(value, skip = new Set()) {
  if (typeof value === 'string') return inline(value);
  if (!value || typeof value !== 'object') return value;
  const next = (v) => inlineAll(v, skip);
  if (Array.isArray(value)) return value.map(next);
  if (value instanceof Set) return new Set([...value].map(next));
  if (value instanceof Map) return new Map([...value].map(([k, v]) => [next(k), next(v)]));
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [inline(k), skip.has(k) ? v : next(v)]));
}
