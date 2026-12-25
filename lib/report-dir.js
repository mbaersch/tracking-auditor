// ── lib/report-dir.js ────────────────────────────────────────────────────────

import { mkdirSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPORTS = fileURLToPath(new URL('../reports', import.meta.url));

/** Verzeichnis eines Projekts unter reports/, Unterordner erlaubt. Wirft, wenn es ausserhalb liegt. */
export function projectDir(project, root = REPORTS) {
  const dir = resolve(root, project);
  const inside = relative(root, dir);
  if (!inside || inside.split(/[\\/]/)[0] === '..' || isAbsolute(inside)) {
    throw new Error(`--project "${project}" liegt nicht unter reports/`);
  }
  return dir;
}

/** Wie projectDir(), beendet das Script bei ungueltigem Namen. Vor der Messung aufrufen. */
export function reportDirFor(project) {
  try {
    const dir = projectDir(project);
    mkdirSync(dir, { recursive: true });
    return dir;
  } catch (err) {
    console.error(`  FEHLER: ${err.message}`);
    process.exit(1);
  }
}
