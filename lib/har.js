// ── lib/har.js ───────────────────────────────────────────────────────────────
//
// HAR-Export der von lib/collector.js aufgezeichneten Requests. Die Phase steht je
// Eintrag im Feld `_phase`, eine Blockade durch die CSP in `_blocked`. Zugangsdaten und
// Klartext-Nutzerdaten sind geschwaerzt (lib/redact.js).

import { redactHar } from './redact.js';

const toList = (headers) => Object.entries(headers || {}).map(([name, value]) => ({ name, value }));

function queryString(url) {
  try { return [...new URL(url).searchParams].map(([name, value]) => ({ name, value })); }
  catch { return []; }
}

export function buildHAR(requests, { creator, title }) {
  const entries = requests.map(r => {
    const time = r.endTime ? r.endTime - r.startTime : 0;
    return {
      startedDateTime: new Date(r.startTime).toISOString(),
      time,
      request: {
        method: r.method,
        url: r.url,
        httpVersion: 'HTTP/1.1',
        headers: toList(r.headers),
        queryString: queryString(r.url),
        cookies: [],
        headersSize: -1,
        bodySize: r.postData ? r.postData.length : 0,
        ...(r.postData ? { postData: { mimeType: r.headers?.['content-type'] || '', text: r.postData } } : {}),
      },
      response: {
        status: r.status || 0,
        statusText: '',
        httpVersion: 'HTTP/1.1',
        headers: toList(r.responseHeaders),
        cookies: [],
        content: { size: 0, mimeType: r.responseHeaders?.['content-type'] || '' },
        redirectURL: r.responseHeaders?.location || '',
        headersSize: -1,
        bodySize: -1,
      },
      cache: {},
      timings: { send: 0, wait: time, receive: 0 },
      _phase: r.phase,
      ...(r.blocked ? { _blocked: r.blocked } : {}),
    };
  });

  return redactHar({
    log: {
      version: '1.2',
      creator: { name: creator, version: '1.0' },
      pages: [{
        startedDateTime: entries[0]?.startedDateTime ?? new Date().toISOString(),
        id: 'page_1',
        title,
        pageTimings: {},
      }],
      entries,
    },
  });
}
