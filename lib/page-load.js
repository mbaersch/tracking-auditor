// ── lib/page-load.js ─────────────────────────────────────────────────────────
//
// page.goto wirft auch dann, wenn nur das Warten auf networkidle ablaeuft. openPage
// trennt das von Seiten, die gar nicht geladen wurden (DNS, TLS, keine Antwort).

const NO_PAGE = /^(about:blank|chrome-error:)/;

/**
 * @returns {Promise<{error: string|null, status: number|null, timedOut: boolean}>}
 *   error: Seite nicht geladen; status: HTTP-Status des Dokuments;
 *   timedOut: Seite ist da, laedt aber noch
 */
export async function openPage(page, url, { waitUntil = 'networkidle', timeout = 20000 } = {}) {
  let loaded = false;
  let status = null;
  const main = page.mainFrame();
  const onNavigated = (frame) => { if (frame === main && !NO_PAGE.test(frame.url())) loaded = true; };
  const onResponse = (resp) => {
    const req = resp.request();
    if (req.isNavigationRequest() && req.frame() === main) status = resp.status();
  };
  page.on('framenavigated', onNavigated);
  page.on('response', onResponse);
  try {
    await page.goto(url, { waitUntil, timeout });
    return { error: null, status, timedOut: false };
  } catch (err) {
    if (loaded) return { error: null, status, timedOut: true };
    const text = err.name === 'TimeoutError'
      ? `keine Antwort innerhalb von ${timeout / 1000} s`
      : err.message.split('\n')[0].replace(/^page\.goto: /, '');
    return { error: text, status, timedOut: false };
  } finally {
    page.off('framenavigated', onNavigated);
    page.off('response', onResponse);
  }
}
