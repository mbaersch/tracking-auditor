// Startet audit.js als eigenen Prozess gegen eine Testseite und liefert Ausgabe und Report.
// Asynchron: der Testseiten-Server laeuft im Testprozess und muss weiter antworten.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { startServer } from '../../test-pages/server.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** @param {object[]} schritte - Bedienung des sichtbaren Browsers, siehe bediener.js */
export function starte(skript, args, schritte = []) {
  return new Promise((ok, fail) => {
    const p = spawn(process.execPath, ['--import', new URL('./bediener.js', import.meta.url).href, ROOT + skript, ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 200_000, // sonst bleibt nach einem Test-Timeout das Browserfenster offen
      env: { ...process.env, BEDIENUNG: JSON.stringify(schritte) },
    });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('error', fail);
    p.on('close', (code) => ok({ code, out }));
  });
}

/** Je Test ein eigenes Projekt: Report-Dateinamen sind nur minutengenau. */
export async function auditSeite(seite, projekt, args = [], schritte = []) {
  const server = await startServer();
  try {
    const url = `http://127.0.0.1:${server.address().port}/${seite}`;
    const { code, out } = await starte('audit.js', ['--url', url, '--project', `ci-browser/${projekt}`, ...args], schritte);
    const datei = out.match(/Report: (.+\.md)/)?.[1].trim();
    const har = out.match(/HAR: +(.+\.har)/)?.[1].trim();
    return {
      code, out,
      report: datei ? readFileSync(datei, 'utf-8') : '',
      har: har ? JSON.parse(readFileSync(har, 'utf-8')).log.entries : [],
    };
  } finally {
    server.close();
  }
}
