#!/usr/bin/env node

/**
 * flow-recorder.js – Zeichnet EINEN Checkout-Flow-Lauf auf (Baseline oder
 * Post-Umstellung). Du klickst den Funnel durch (Produkt -> Warenkorb ->
 * Checkout -> Adresse), ein Overlay markiert die Phasen. Erzeugt pro Lauf:
 *   - <base>.har         natives Playwright-HAR (Roh-Beweis)
 *   - <base>-snapshot.json  delta-freundliche Analyse (Trackers/PII/Consent/SST)
 *   - <base>-report.md   menschenlesbarer Einzelreport
 *
 * Der Snapshot ist die dauerhafte Grundlage fuer flow-delta.js (asynchroner
 * Vorher/Nachher-Vergleich). Analyse + Report kommen aus flow-lib.js, damit
 * Recorder und flow-analyze.js (HAR-Input) exakt dasselbe Schema erzeugen.
 *
 * Hinweis: Der Browser startet ohne eigenes Profil (kein Login, keine Extensions).
 * Braucht der Flow beides, das HAR im eigenen Browser aufnehmen (DevTools ->
 * "Save all as HAR") und mit flow-analyze.js auswerten.
 *
 * Usage:
 *   node flow-recorder.js --url <url> --project <name> --label <label> [options]
 *
 * Required:
 *   --url       Start-URL (Shop-Startseite)
 *   --project   Projektname (bestimmt reports/<project>/)
 *   --label     Lauf-Label, z.B. "baseline" oder "post-gtm"
 *
 * Optional:
 *   --headless  Headless statt sichtbar (Default: sichtbar -- du musst klicken!)
 */

import { chromium } from './lib/playwright.js';
import { createCollector } from './lib/collector.js';
import { openPage } from './lib/page-load.js';
import { AuditAborted, errorText } from './lib/overlay.js';
import { openPhaseCard } from './browser-ui.js';
import { writeFileSync, existsSync, mkdirSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

// Analyse + Report zentral aus flow-lib (Single Source of Truth, geteilt mit
// flow-analyze.js) -- kein eigener Klassifikations-Code mehr im Recorder.
import {
  analyze, generateReport, getHostname, hostForFilename, slug, timestamp,
} from './flow-lib.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

// ── CLI args ──────────────────────────────────────────────────────────────────

const args = process.argv.slice(2);
const get = (flag) => { const i = args.indexOf(flag); return i !== -1 ? args[i + 1] : null; };
const has = (flag) => args.includes(flag);

const url = get('--url');
const project = get('--project');
const label = get('--label');
const headless = has('--headless');

if (!url || !project || !label) {
  console.error('Usage: node flow-recorder.js --url <url> --project <name> --label <label>');
  process.exit(1);
}

// Funnel-Phasen (Reihenfolge = Anzeige im Overlay). Der Recorder startet in
// 'start'; jeder Button-Klick stempelt die folgenden Requests mit dieser Phase.
const PHASES = [
  { id: 'consent', label: 'Consent erteilt' },
  { id: 'product', label: 'Produktseite' },
  { id: 'cart', label: 'In den Warenkorb' },
  { id: 'checkout', label: 'Checkout gestartet' },
  { id: 'address', label: 'Adresse eingegeben' },
];

// ── Main ────────────────────────────────────────────────────────────────────

async function main() {
  const host = getHostname(url);
  const reportDir = resolve(__dirname, 'reports', project);
  if (!existsSync(reportDir)) mkdirSync(reportDir, { recursive: true });

  const ts = timestamp();
  const base = `flow-${hostForFilename(url)}-${slug(label)}-${ts}`;
  const harFile = `${base}.har`;
  const snapshotFile = `${base}-snapshot.json`;
  const reportFile = `${base}-report.md`;
  const harPath = resolve(reportDir, harFile);

  console.log(`\n  Flow-Recorder — ${label}`);
  console.log(`  URL: ${url}`);
  console.log(`  Klick den Funnel durch und markiere die Phasen im Overlay.`);
  console.log(`  "Aufnahme beenden" schliesst die Aufzeichnung.\n`);

  const browser = await chromium.launch({ headless });
  const context = await browser.newContext({
    recordHar: { path: harPath, content: 'embed' },
    viewport: null,
  });
  const page = await context.newPage();

  const collector = await createCollector(context, 'start');
  const phasesReached = new Set(['start']);

  try {
    const load = await openPage(page, url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    if (load.error) throw new Error(`${url} konnte nicht geladen werden: ${load.error}`);
    if (load.status >= 400) console.warn(`  WARNUNG: Die Seite antwortet mit HTTP ${load.status}`);

    const card = openPhaseCard(page, {
      subtitle: `${label} · ${host}`,
      phases: PHASES,
      onPhase: (phase) => {
        collector.setPhase(phase);
        phasesReached.add(phase);
        console.log(`  Phase -> ${phase}`);
      },
    });
    try {
      await card.finished;
      console.log(`\n  Aufnahme beendet — analysiere...`);
    } catch (err) {
      if (!(err instanceof AuditAborted)) throw err;
      console.log(`\n  Fenster geschlossen — analysiere, was aufgezeichnet wurde...`);
    }
  } finally {
    // Context schliessen flusht das HAR auf die Platte.
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
  }

  const requests = collector.getAll();
  const analysis = await analyze(requests, url);

  const meta = {
    url, label, project, timestamp: ts,
    host, source: 'live', phasesReached: [...phasesReached],
    harFile, snapshotFile, reportFile,
  };

  const snapshot = { meta, ...analysis };
  writeFileSync(resolve(reportDir, snapshotFile), JSON.stringify(snapshot, null, 2), 'utf-8');
  writeFileSync(resolve(reportDir, reportFile), generateReport(analysis, meta), 'utf-8');

  console.log(`\n  Requests:  ${requests.length}`);
  console.log(`  Trackers:  ${analysis.trackers.length}`);
  console.log(`  PII-Vendors: ${analysis.pii.length}`);
  console.log(`\n  Snapshot: ${resolve(reportDir, snapshotFile)}`);
  console.log(`  Report:   ${resolve(reportDir, reportFile)}`);
  console.log(existsSync(harPath) ? `  HAR:      ${harPath}\n` : '  HAR:      nicht geschrieben (Browser vorher beendet)\n');
}

main().catch(err => { console.error('\n  FEHLER:', errorText(err)); process.exit(1); });
