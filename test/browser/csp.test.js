// Echter Audit-Lauf (Chromium, headful) gegen test-pages/csp-test.html: Auto-Erkennung der CMP
// (Fakecentrics), Accept/Reject-Klick und CSP-Blockaden im Report. Braucht Playwright (NODE_PATH).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditSeite } from './audit-lauf.js';

test('Audit gegen die CSP-Testseite', { timeout: 240_000 }, async () => {
  const { code, out, report } = await auditSeite('csp-test.html', 'csp');
  assert.equal(code, 0, out);
  assert.match(out, /CMP erkannt: Fakecentrics/);
  assert.match(out, /Accept-Button geklickt/);
  assert.match(out, /Reject-Button geklickt/);

  assert.match(report, /\*\*CMP:\*\* Fakecentrics/);
  const csp = report.split('## CSP-Blockaden')[1]?.split('\n## ')[0] ?? '';
  const hosts = new Set([...csp.matchAll(/\| https:\/\/([^/]+)\//g)].map(m => m[1]));
  assert.deepEqual([...hosts].sort(), [
    'analytics.tiktok.com', 'connect.facebook.net', 'googleads.g.doubleclick.net',
    'region1.analytics.google.com', 'snap.licdn.com',
  ]);

  // Blockiertes wurde nie gesendet: kein aktiver Tracker, aber in der Zusammenfassung genannt.
  assert.doesNotMatch(report, /\| (LinkedIn Insight Tag|Meta Pixel|TikTok Pixel) \| ja/);
  assert.match(report, /\*\*⚠ CSP blockiert Tracking:\*\* .*Meta Pixel/);
  assert.equal(csp.match(/googleads\.g\.doubleclick\.net/g).length, 1, 'Zufallswert in der URL darf keine zweite Zeile ergeben');
});
