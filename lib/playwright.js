// Playwright liegt global (NODE_PATH). ESM-Imports ignorieren NODE_PATH, daher hier per require laden
// und nicht auf `import ... from 'playwright'` zurückstellen. Erst beim launch laden: npm test
// importiert audit.js/compare.js ohne installiertes Playwright (CI-Job "tests").
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

/**
 * Startet Chromium mit Sandbox; Playwright schaltet sie sonst ab. Als root und auf Systemen
 * ohne unprivilegierte Namespaces (viele Container) startet Chromium damit nicht, dort geht
 * es mit einer Warnung ohne Sandbox weiter.
 */
async function launch(options = {}) {
  const { chromium } = require('playwright');
  try {
    return await chromium.launch({ chromiumSandbox: true, ...options });
  } catch (err) {
    if (options.chromiumSandbox !== undefined || !/sandbox/i.test(err.message)) throw err;
    console.warn('  WARNUNG: Chromium-Sandbox nicht verfuegbar (root oder eingeschraenkte Namespaces), Start ohne Sandbox. Nur vertrauenswuerdige Seiten oeffnen.');
    return chromium.launch({ ...options, chromiumSandbox: false });
  }
}

export const chromium = { launch };
