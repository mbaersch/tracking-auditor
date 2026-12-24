// Banner ohne Ablehnen-Option: Der Audit darf im Reject-Durchlauf nie den Accept-Button klicken.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditSeite } from './audit-lauf.js';

test('acceptOnly in der Bibliothek: Post-Reject entfaellt und ist im Report begruendet', { timeout: 240_000 }, async () => {
  const { code, out, report } = await auditSeite('ohne-reject.html?cmp=enzuzo', 'accept-only');
  assert.equal(code, 0, out);
  assert.match(out, /CMP erkannt: Enzuzo/);
  assert.match(out, /keine Ablehnung – uebersprungen/);
  assert.doesNotMatch(out, /Reject-Button geklickt/);
  assert.match(report, /Nicht geprueft:\*\* Die CMP bietet keine Ablehnung an \(Enzuzo, laut CMP-Bibliothek/);
  assert.doesNotMatch(report, /trotz Reject/);
});

test('kein Reject-Selektor: Consent-Card mit "Keine Ablehnung möglich"', { timeout: 240_000 }, async () => {
  const { code, out, report } = await auditSeite('ohne-reject.html?cmp=mediawiki', 'manuell', [], [{ karte: 'Keine Ablehnung möglich' }]);
  assert.equal(code, 0, out);
  assert.match(out, /Kein eindeutiger Reject-Selektor fuer MediaWiki CookieWarning/);
  assert.doesNotMatch(out, /Reject-Button geklickt/);
  assert.match(report, /Nicht geprueft:\*\* .*im Audit manuell bestaetigt/);
});
