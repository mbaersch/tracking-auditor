// Kurzlebiger Server und Browser fuer einzelne Browser-Tests.
import { createServer } from 'node:http';
import { chromium } from '../../lib/playwright.js';

/** Kleiner Server: Pfad -> HTML oder Handler. */
export async function mitServer(seiten, fn) {
  const server = createServer((req, res) => {
    const seite = seiten[new URL(req.url, 'http://x').pathname];
    if (typeof seite === 'function') return seite(req, res);
    res.writeHead(seite === undefined ? 404 : 200, { 'content-type': 'text/html' }).end(seite ?? '');
  });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  try { return await fn(`http://127.0.0.1:${server.address().port}`); } finally { server.closeAllConnections(); server.close(); }
}

export async function mitBrowser(fn) {
  const browser = await chromium.launch();
  try { return await fn(browser); } finally { await browser.close(); }
}
