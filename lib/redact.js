// ── lib/redact.js ────────────────────────────────────────────────────────────
//
// Schwaerzt Zugangsdaten und personenbezogene Daten im Klartext, bevor etwas in einen
// Report oder ein HAR geschrieben wird. Ausgewertet wird immer das Original.
//
// Feldnamen bleiben stehen und Klartext wird durch einen Platzhalter ersetzt, nicht
// entfernt: Ein geschwaerztes HAR liefert in flow-analyze.js denselben Befund (Feld
// vorhanden, Klartext). Gehashte Werte bleiben erhalten.
//
// Grenze: In base64-, gzip- oder anders kodierten Payloads wird nichts gefunden.

export const REDACTED = 'REDACTED';
const REDACTED_EMAIL = 'redacted@example.invalid';
const MAX_BODY = 1024 * 1024;

const CREDENTIAL_NAME = /(password|passwort|passwd|token|secret|apikey|csrf|xsrf|sessid|jsessionid)$|^(pwd|pass|auth|authorization|gtmauth|jwt|sessionkey)$/;
const PERSONAL_NAME = new RegExp([
  '(firstname|lastname|fullname|surname|givenname|familyname|vorname|nachname|customername)$',
  '^(tel|telephone|telefon|telefonnummer|handy|handynummer)$',
  '^(billing|shipping|customer|user|contact|mobile|home|work)?phone(number)?$',
  '^(billing|shipping|customer|user)?(street|streetaddress|strasse|address|address1|addressline1)$',
  '^(birthday|birthdate|dateofbirth|dob|geburtsdatum|iban)$',
].join('|'));
/** Kurznamen der Meta-Nutzerdaten, nur innerhalb von ud[…] bzw. udff[…] eindeutig. */
const META_USER_DATA = /ud(ff)?\[(ph|fn|ln|db)\]/;

const HASH = /^([0-9a-f]{32}|[0-9a-f]{40}|[0-9a-f]{64}|[\w+/-]{43}=?)$/i;
const NO_VALUE = /^(true|false|null|undefined|0|1|)$/i;

const decode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };

function isSensitiveName(rawName) {
  const name = decode(rawName);
  if (META_USER_DATA.test(name)) return true;
  // Verschachtelte Namen (ep.user_data.phone_number, address[0][street]) am letzten Teil messen
  const last = name.split(/[.[\]]+/).filter(p => p && !/^\d+$/.test(p)).pop() || '';
  const normalized = last.toLowerCase().replace(/[^a-z0-9]/g, '');
  return CREDENTIAL_NAME.test(normalized) || PERSONAL_NAME.test(normalized);
}

const keepsValue = (value) => {
  const plain = decode(value).trim();
  return NO_VALUE.test(plain) || plain.split(',').every(v => HASH.test(v.trim()));
};

/** Wert eines benannten Felds (Parameter, Cookie, Storage-Eintrag). */
export function redactValue(name, value) {
  const text = String(value ?? '');
  return isSensitiveName(name) && !keepsValue(text) ? REDACTED : redactText(text);
}

const USERINFO = /\b([a-z][a-z0-9+.-]{1,20}:\/\/)[^/\s?#@"'\\]{1,300}@/gi;
const JWT = /\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]+/g;
const AUTH_SCHEME = /\b(Bearer|Basic)(\s+|%20)[\w.~+/-]{8,}=*/g;
// Der erste Teil haelt ein direkt davor stehendes %3D aus der Adresse heraus.
const EMAIL = /(%(?:25)*[0-9a-f]{2})?(?:[\w.+-]|%(?:25)*2b){1,64}(@|%(?:25)*40)(?:[a-z0-9-]{1,63}\.){1,5}[a-z]{2,24}\b/gi;
const PARAM = /(^|[?&;#\s"'])([\w.\-%[\]]{1,80})=([^&;#\s"'\\<>]+)/g;
// Parameter einer URL, die selbst als Parameterwert unterwegs ist (z. B. dl= bei GA4)
const NESTED_PARAM = /(%(?:25)*(?:3f|26|23))([\w.-]{1,80})(%(?:25)*3d)((?:(?!%(?:25)*(?:26|23))[^&;#\s"'\\<>])+)/gi;
const JSON_STRING = /"((?:[^"\\]|\\.){1,80})"(\s*:\s*)"((?:[^"\\]|\\.)+)"/g;
const JSON_NUMBER = /"([^"\\]{1,80})"(\s*:\s*)(-?\d[\d.eE+-]*)/g;
const JSON_LIST = /"([^"\\]{1,80})"(\s*:\s*)\[([^[\]{}]{1,5000})\]/g;
// JSON als String in JSON: Anfuehrungszeichen mit Backslash
const NESTED_JSON = /(\\+)"([\w.\- ]{1,80})\1"(\s*:\s*)\1"((?:(?!\\*").)+)\1"/g;
const MULTIPART = /(name="([^"\r\n]{1,80})"(?:\r?\n[^\r\n]+)*\r?\n\r?\n)([^\r\n]+)/g;
// Kompakte Nutzerdaten von Google: em=tv.1~em.<Wert>~pn.<Wert>~fn0.<Wert>
const GOOGLE_USER_DATA = /(~|%7e)((?:pn|fn|ln|sa)\d*)\.((?:(?!%7e)[^~&\s"'\\])+)/gi;

/** Schwaerzt in beliebigem Text: URLs, Form- und JSON-Bodies, Header- und Storage-Werte. */
export function redactText(text) {
  if (typeof text !== 'string' || text.length < 4) return text;
  const byName = (name, value, replace, original) =>
    isSensitiveName(name) && !keepsValue(value) ? replace : original;

  return text
    .replace(JSON_STRING, (m, k, sep, v) => byName(k, v, `"${k}"${sep}"${REDACTED}"`, m))
    .replace(JSON_NUMBER, (m, k, sep, v) => byName(k, v, `"${k}"${sep}"${REDACTED}"`, m))
    .replace(JSON_LIST, (m, k, sep, list) => isSensitiveName(k)
      ? `"${k}"${sep}[${list.replace(/"((?:[^"\\]|\\.)*)"|-?\d[\d.eE+-]*/g, (item, s) => keepsValue(s ?? item) ? item : `"${REDACTED}"`)}]`
      : m)
    .replace(NESTED_JSON, (m, esc, k, sep, v) => byName(k, v, `${esc}"${k}${esc}"${sep}${esc}"${REDACTED}${esc}"`, m))
    .replace(MULTIPART, (m, head, k, v) => byName(k, v, head + REDACTED, m))
    .replace(PARAM, (m, pre, k, v) => byName(k, v, `${pre}${k}=${REDACTED}`, m))
    .replace(NESTED_PARAM, (m, pre, k, eq, v) => byName(k, v, pre + k + eq + REDACTED, m))
    .replace(GOOGLE_USER_DATA, (m, pre, k, v) => keepsValue(v) ? m : `${pre}${k}.${REDACTED}`)
    .replace(USERINFO, '$1')
    .replace(JWT, REDACTED)
    .replace(AUTH_SCHEME, `$1$2${REDACTED}`)
    .replace(EMAIL, (_m, pre = '', at) => pre + REDACTED_EMAIL.replace('@', at));
}

const SESSION_COOKIE = /sess(ion)?(_?id)?$|auth|token|csrf|xsrf|login|jwt|secret/i;

/** httpOnly-Cookies sind fuer Skripte unlesbar, weil sie Zugang geben; dasselbe gilt fuer den Report. */
export function redactCookie({ name, value, httpOnly }) {
  return httpOnly || SESSION_COOKIE.test(name) ? REDACTED : redactValue(name, value);
}

const SECRET_HEADER = /authorization|cookie|token|api-?key|secret|csrf|xsrf|session|server-preview/i;

function redactHeader(name, value) {
  if (/^cookie$/i.test(name)) return value.replace(/=[^;]*/g, `=${REDACTED}`);
  if (/^set-cookie$/i.test(name)) return value.replace(/^([^=;\r\n]*)=[^;\r\n]*/gm, `$1=${REDACTED}`);
  return SECRET_HEADER.test(name) ? REDACTED : redactText(value);
}

function redactDeep(value) {
  if (typeof value === 'string') return redactText(value);
  if (Array.isArray(value)) return value.map(redactDeep);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redactDeep(v)]));
}

const mapValues = (list, fn) => (Array.isArray(list) ? list : [])
  .map(item => ({ ...item, value: fn(String(item.name ?? ''), String(item.value ?? '')) }));

function redactMessage(message = {}) {
  const out = redactDeep(message);
  if (message.headers) out.headers = mapValues(message.headers, redactHeader);
  if (message.cookies) out.cookies = mapValues(message.cookies, () => REDACTED);
  if (message.queryString) out.queryString = mapValues(message.queryString, redactValue);
  if (message.postData?.params) out.postData.params = mapValues(message.postData.params, redactValue);
  return out;
}

/**
 * Geschwaerzte Kopie eines HAR, auch aus den DevTools. Antwort-Inhalte entfallen ganz: Sie
 * enthalten Seiten mit Kundendaten und werden fuer keine Auswertung gebraucht.
 */
export function redactHar(har) {
  const entries = (har?.log?.entries || []).map(({ request = {}, response = {}, ...rest }) => {
    const { postData } = request;
    const tooLong = postData?.text?.length > MAX_BODY;
    const content = { ...response.content };
    delete content.text;
    delete content.encoding;
    return {
      ...redactDeep(rest),
      request: redactMessage(tooLong ? {
        ...request,
        postData: { ...postData, text: postData.text.slice(0, MAX_BODY), comment: `gekuerzt, Original ${postData.text.length} Zeichen` },
      } : request),
      response: redactMessage({ ...response, content }),
    };
  });
  return { ...har, log: { ...har.log, ...(har.log?.pages ? { pages: redactDeep(har.log.pages) } : {}), entries } };
}
