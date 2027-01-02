// Suche nach Buttons und Selektoren im Dokument der Seite und in ihren iframes: CMPs wie Sourcepoint
// oder TrustArc zeigen ihren Banner in einem iframe, in den ein Selektor der Seite nicht hineinreicht.

const POLL_MS = 200;
// Ein haengendes iframe (z.B. eine Anzeige, die nie fertig laedt) darf die Suche nicht aufhalten.
const FRAME_TIMEOUT_MS = 2000;

const within = (promise, fallback) => {
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(resolve, FRAME_TIMEOUT_MS, fallback); });
  return Promise.race([promise.catch(() => fallback), late]).finally(() => clearTimeout(timer));
};

/** Alle Dokumente, in denen `frame` steckt, von innen nach aussen, mit `frame` selbst. */
export function frameChain(frame) {
  const chain = [];
  for (let f = frame; f; f = f.parentFrame()) chain.push(f);
  return chain;
}

/**
 * Das Dokument der Seite und alle sichtbaren iframes, das Hauptdokument zuerst. Der Inhalt eines
 * 0x0 grossen iframes gilt Playwright als sichtbar, deshalb zaehlt die Sichtbarkeit des iframes selbst.
 */
export async function visibleFrames(page) {
  const shown = new Map([[page.mainFrame(), Promise.resolve(true)]]);
  const isShown = (frame) => {
    if (!shown.has(frame)) {
      shown.set(frame, within((async () => {
        const parent = frame.parentFrame();
        return !!parent && await isShown(parent) && await (await frame.frameElement()).isVisible();
      })(), false));
    }
    return shown.get(frame);
  };
  const frames = page.frames();
  const visible = await Promise.all(frames.map(isShown));
  return frames.filter((_, i) => visible[i]);
}

/**
 * Erstes Dokument, in dem der erste Treffer des Selektors sichtbar ist.
 * @returns {Promise<{frame: object, button: object} | null>} `button` ist ein Playwright-Locator
 */
export async function findVisible(page, selector, frames = null) {
  const candidates = frames ?? await visibleFrames(page);
  const visible = await Promise.all(candidates.map(f => within(f.locator(selector).first().isVisible(), false)));
  const frame = candidates[visible.indexOf(true)];
  return frame ? { frame, button: frame.locator(selector).first() } : null;
}

/** Wie findVisible, wartet aber bis zu `timeout` ms auf einen Treffer. */
export async function waitForVisible(page, selector, timeout) {
  const end = Date.now() + timeout;
  for (;;) {
    const hit = await findVisible(page, selector);
    if (hit || Date.now() >= end) return hit;
    await page.waitForTimeout(POLL_MS);
  }
}

/** Anzahl der Treffer im Dokument der Seite und in den sichtbaren iframes. Wirft bei ungueltigem Selektor. */
export async function countMatches(page, selector) {
  const [main, ...inner] = await visibleFrames(page);
  const counts = await Promise.all([main.locator(selector).count(), ...inner.map(f => within(f.locator(selector).count(), 0))]);
  return counts.reduce((sum, n) => sum + n, 0);
}

/** IDs der Elemente um einen Button, von innen nach aussen, auch ueber Shadow- und iframe-Grenzen. */
export async function surroundingIds({ frame, button }) {
  const collect = (el) => {
    const ids = [];
    for (let node = el; node && node !== document.body; node = node.parentNode ?? node.host) {
      if (node.id) ids.push(`#${CSS.escape(node.id)}`);
    }
    return ids;
  };
  const ids = (await button.evaluate(collect)).slice(await button.evaluate(el => (el.id ? 1 : 0)));
  for (const f of frameChain(frame).slice(0, -1)) ids.push(...await (await f.frameElement()).evaluate(collect));
  return ids;
}
