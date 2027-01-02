// Regeln fuer cmp-library.json: Ein Eintrag darf im Reject-Durchlauf nicht zum Zustimmen fuehren,
// und Namen landen im Browser-Overlay und im Report.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { rejectMode, cmpKey, findCMPKey, scanCMPs, pickCMP } from '../lib/cmp.js';

const library = JSON.parse(readFileSync(new URL('../cmp-library.json', import.meta.url), 'utf-8'));
const FELDER = new Set(['name', 'accept', 'reject', 'rejectSteps', 'acceptOnly', 'detect', 'shadowDom', 'priority', 'learnedAt', 'source', 'note']);

test('cmp-library.json: Aufbau und Reject-Angaben je Eintrag', () => {
  for (const [key, cmp] of Object.entries(library)) {
    assert.match(cmp.name, /^[^<>"\r\n|]{1,60}$/, `${key}: name`);
    assert.ok(typeof cmp.accept === 'string' && cmp.accept, `${key}: accept fehlt`);
    assert.doesNotMatch(cmp.accept, /^(html|body|\*)$/i, `${key}: accept zu allgemein`);
    assert.notEqual(cmp.reject, cmp.accept, `${key}: reject wuerde zustimmen`);
    if (cmp.acceptOnly) assert.ok(!cmp.reject && !cmp.rejectSteps, `${key}: acceptOnly mit Reject-Weg`);
    if (cmp.rejectSteps) assert.equal(cmp.rejectSteps.length, 2, `${key}: rejectSteps`);
    for (const feld of Object.keys(cmp)) assert.ok(FELDER.has(feld), `${key}: unbekanntes Feld ${feld}`);
  }
});

test('rejectMode: nur bei eindeutigem Weg automatisch', () => {
  assert.equal(rejectMode(null), 'manual');
  assert.equal(rejectMode({ accept: '#a', reject: '#b' }), 'auto');
  assert.equal(rejectMode({ accept: '#a', reject: null, rejectSteps: ['#s', '#b'] }), 'auto');
  assert.equal(rejectMode({ accept: '#a', reject: '#a' }), 'manual');
  assert.equal(rejectMode({ accept: '#a', reject: null }), 'manual');
  assert.equal(rejectMode({ accept: '#a', reject: null, acceptOnly: true }), 'none');
});

test('--cmp findet jeden Eintrag ueber Schluessel und Anzeigenamen', () => {
  for (const [key, cmp] of Object.entries(library)) {
    assert.equal(findCMPKey(library, key), key);
    assert.equal(library[findCMPKey(library, cmp.name)]?.name, cmp.name);
    assert.equal(findCMPKey(library, cmp.name.toUpperCase()), findCMPKey(library, cmp.name));
  }
  assert.equal(findCMPKey(library, 'gibt es nicht'), null);
  assert.equal(findCMPKey(library, 'constructor'), null);
  assert.equal(cmpKey('  Müller & Söhne (v2) '), 'müller-söhne-v2');
});

test('Zuordnung: detect vor blossem Accept-Treffer, dann priority', async () => {
  const seite = (...treffer) => {
    const frame = {
      parentFrame: () => null,
      locator: (s) => ({ first: () => ({ isVisible: async () => treffer.includes(s) }), count: async () => Number(treffer.includes(s)) }),
    };
    return { mainFrame: () => frame, frames: () => [frame] };
  };
  const lib = {
    auffang: { name: 'Auffang', accept: '.allow', detect: ['.banner'], priority: 9 },
    ohne: { name: 'Ohne detect', accept: '.allow', detect: [], priority: 1 },
    genau: { name: 'Genau', accept: '.allow', detect: ['#genau'] },
  };
  const keys = async (...treffer) => (await scanCMPs(seite(...treffer), lib)).map(m => m.key);
  assert.deepEqual(await keys('.allow', '.banner', '#genau'), ['genau', 'auffang', 'ohne']);
  assert.deepEqual(await keys('.banner'), []);

  const nurAccept = await scanCMPs(seite('.allow'), { genau: lib.genau });
  assert.equal(nurAccept.length, 1);
  assert.equal(pickCMP(nurAccept), null, 'ohne detect-Treffer kein automatischer Klick');
  assert.equal(pickCMP(await scanCMPs(seite('.allow'), lib)).key, 'ohne');
});
