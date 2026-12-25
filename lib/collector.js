// ── lib/collector.js ─────────────────────────────────────────────────────────
//
// Zeichnet die Requests eines BrowserContext auf (alle Tabs und iframes) und ordnet
// sie Phasen zu. Gemeinsame Quelle fuer audit.js, compare.js und flow-recorder.js.
//
// Die Grenze zwischen "vor" und "nach" der Consent-Entscheidung ist der Klick auf der
// Seite, nicht der Moment, in dem das Tool davon erfaehrt: startPhaseAtClick() sortiert
// bereits erfasste Requests ab diesem Klick nachtraeglich um.

/** Laeuft in jedem Frame vor den Skripten der Seite und meldet echte Klicks mit Uhrzeit. */
function reportClicks(bindingName) {
  const report = window[bindingName];
  const now = Date.now.bind(Date);
  delete window[bindingName];
  if (!report) return;
  window.addEventListener('click', (e) => {
    // Eigene Overlays und von Skripten ausgeloeste Klicks sind keine Entscheidung auf der Seite.
    if (!e.isTrusted || e.target.closest?.('[id^="__audit"]')) return;
    report(now());
  }, true);
}

/** Vor dem ersten page.goto anlegen, sonst fehlen die ersten Requests und Klicks. */
export async function createCollector(context, initialPhase) {
  const entries = [];
  const byRequest = new WeakMap();
  const clicks = [];
  const onClick = [];
  let currentPhase = initialPhase;

  context.on('request', (req) => {
    // Ein Redirect gehoert zur Phase des Requests, der ihn ausgeloest hat.
    const origin = req.redirectedFrom() ? byRequest.get(req.redirectedFrom()) : null;
    const startTime = Date.now();
    const entry = {
      url: req.url(),
      method: req.method(),
      headers: req.headers(),
      postData: (() => { try { return req.postData() || null; } catch { return null; } })(),
      phase: origin?.phase ?? currentPhase,
      startTime,
      causedAt: origin?.causedAt ?? startTime,
    };
    byRequest.set(req, entry);
    entries.push(entry);
  });
  context.on('response', (resp) => {
    const entry = byRequest.get(resp.request());
    if (!entry) return;
    entry.status = resp.status();
    entry.responseHeaders = resp.headers();
    entry.endTime = Date.now();
  });

  context.on('requestfailed', (req) => {
    const entry = byRequest.get(req);
    // Chromium meldet auch Requests, die die CSP der Seite nie rausgelassen hat.
    if (entry && req.failure()?.errorText === 'csp') entry.blocked = 'csp';
  });

  const bindingName = `__audit_click_${Date.now()}`;
  await context.exposeBinding(bindingName, (_source, time) => {
    clicks.push(time);
    for (const resolve of onClick.splice(0)) resolve(time);
  });
  await context.addInitScript(reportClicks, bindingName);

  return {
    getAll: () => [...entries],
    getByPhase: (phase) => entries.filter(e => e.phase === phase),

    /** Neue Phase ab jetzt. */
    setPhase: (phase) => { currentPhase = phase; },

    /** Naechster Klick auf der Seite, in jedem Tab und iframe. */
    nextClick: () => new Promise((resolve) => { onClick.push(resolve); }),

    /**
     * Neue Phase ab dem letzten Klick auf der Seite seit `since`. Ohne Klick (z.B. per
     * Skript geschlossener Banner) gilt `fallback`, sonst der Aufrufzeitpunkt.
     * @returns {boolean} true, wenn ein Klick die Grenze bestimmt hat
     */
    startPhaseAtClick: (phase, { since, fallback = Date.now() }) => {
      const click = clicks.filter(t => t >= since).at(-1);
      const boundary = click ?? fallback;
      for (const e of entries) {
        if (e.phase === currentPhase && e.causedAt >= boundary) e.phase = phase;
      }
      currentPhase = phase;
      return click !== undefined;
    },
  };
}
