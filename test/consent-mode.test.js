// Urteil ueber den Consent-Mode-Wechsel (Pre-Consent -> Accept -> E-Commerce) und fehlende Shop-Events.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeConsentModeTransition, analyzeEcommerceProducts } from '../audit.js';

const ping = (gcs, extra = {}) => ({ gcs, gcd: '-', event: null, ...extra });
const status = (pre, post, ecom = []) => analyzeConsentModeTransition({
  preConsent: { consentMode: pre }, postAccept: { consentMode: post },
  ecommerce: ecom.map((consentMode, i) => ({ name: `Schritt ${i}`, consentMode })),
}).status;

test('Consent Mode: Update nur, wenn ein Purpose neu erteilt ist', () => {
  assert.equal(status([ping('G100')], [ping('G111')]), 'update_ok');
  assert.equal(status([ping('G100')], [ping('G101')]), 'update_ok');
  assert.equal(status([ping('G100')], [ping('G100'), ping('G111')]), 'update_ok');
  assert.equal(status([ping('G1--')], [ping('G111')]), 'update_ok');
  assert.equal(status([ping('G100')], [ping('G100')]), 'no_update');
  assert.equal(status([ping('G100')], [ping('G100', { event: 'consent_update' })]), 'no_update');
  assert.equal(status([ping('G101')], [ping('G100')]), 'no_update');
  assert.equal(status([ping('G100')], []), 'no_update');
});

test('Consent Mode: consent_update ohne gcs zaehlt ueber den gcd', () => {
  assert.equal(status([ping('G100')], [ping('-', { event: 'consent_update', gcd: '13r3r3r2r5l1' })]), 'update_ok');
  assert.equal(status([ping('G100')], [ping('-', { event: 'consent_update', gcd: '13q3q3q2q5l1' })]), 'no_update');
});

test('Consent Mode: schon vor der Einwilligung erteilt', () => {
  assert.equal(status([ping('G111')], [ping('G111')]), 'already_granted');
  assert.equal(status([ping('G111')], [ping('G100')]), 'already_granted');
});

test('Consent Mode: Pings ohne gcs verdecken den ersten echten Wert nicht', () => {
  assert.equal(status([ping('-'), ping('G100')], [ping('G111')]), 'update_ok');
  assert.equal(status([ping('-')], [ping('G111')]), 'no_consent_mode');
});

test('Consent Mode: ein veralteter Ping im Shop-Schritt reicht', () => {
  assert.equal(status([ping('G100')], [ping('G111')], [[ping('G111'), ping('G100')]]), 'ecom_stale');
  assert.equal(status([ping('G100')], [ping('G111')], [[ping('G111')]]), 'update_ok');
});

const fehlend = (name, dataLayerDiff) => analyzeEcommerceProducts([{ name, dataLayerDiff }]).missingEvents.map(m => m.step);

test('Fehlende Events: der Event-Name zaehlt, nicht die Produktdaten', () => {
  const items = [{ item_id: '1', item_name: 'A', price: 5 }];
  assert.deepEqual(fehlend('Add-to-Cart', [{ event: 'add_to_cart', value: 5 }]), []);
  assert.deepEqual(fehlend('Add-to-Cart', [{ 0: 'event', 1: 'add_to_cart', 2: { items } }]), []);
  assert.deepEqual(fehlend('Produkt-Seite', [{ event: 'view_item_list', ecommerce: { items } }]), ['Produkt-Seite']);
  assert.deepEqual(fehlend('Checkout', []), ['Checkout']);
});
