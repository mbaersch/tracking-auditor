// Recorder-Durchlauf: Seite laden, Phase setzen, Aufnahme beenden, Snapshot schreiben.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { starte } from './audit-lauf.js';
import { startServer } from '../../test-pages/server.mjs';

test('Flow-Recorder zeichnet auf und schreibt den Snapshot', { timeout: 60_000 }, async () => {
  const server = await startServer();
  try {
    const url = `http://127.0.0.1:${server.address().port}/flow-test.html`;
    const { code, out } = await starte('flow-recorder.js', ['--url', url, '--label', 'test', '--project', 'ci-browser/flow', '--headless'], [
      { karte: 'Checkout gestartet' }, { seite: '#hit' }, { karte: 'Aufnahme beenden' },
    ]);
    assert.equal(code, 0, out);
    const snapshot = JSON.parse(readFileSync(out.match(/Snapshot: (.+\.json)/)[1].trim(), 'utf-8'));
    assert.ok(snapshot.meta.phasesReached.includes('checkout'), out);
    const ga4 = snapshot.trackers.find(t => t.key === 'ga4');
    assert.deepEqual(ga4?.phases, ['checkout']);
  } finally {
    server.close();
  }
});
