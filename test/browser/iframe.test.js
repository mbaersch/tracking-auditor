// Consent-Banner in iframes: Erkennung, automatischer Klick im Audit und Einlernen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scanCMPs, pickCMP } from '../../lib/cmp.js';
import { countMatches, findVisible } from '../../lib/frames.js';
import { starte } from './audit-lauf.js';
import { mitServer, mitBrowser } from './hilfen.js';

const ACCEPT = '<button class="sp_choice_type_11">Ja</button>';
const rahmen = (inhalt, attribute = '') => `<iframe ${attribute} srcdoc='${inhalt}'></iframe>`;

test('Suche: nur sichtbare iframes, Hauptdokument zuerst, detect im iframe oder darum herum', { timeout: 30_000 }, async () => {
  const sourcepoint = { name: 'Sourcepoint', accept: 'button.sp_choice_type_11', reject: null, detect: ["[id^='sp_message_container']"] };
  const ohneDetect = { ...sourcepoint, detect: [] };
  await mitBrowser(async (browser) => {
    const page = await browser.newPage();
    const erkannt = async (html, eintrag = sourcepoint) => {
      await page.setContent(html, { waitUntil: 'load' });
      return pickCMP(await scanCMPs(page, { x: eintrag }))?.key ?? null;
    };
    const container = (inhalt) => `<div id="sp_message_container_1">${inhalt}</div>`;
    assert.equal(await erkannt(container(rahmen(ACCEPT))), 'x');
    assert.equal(await erkannt(rahmen(container(ACCEPT).replaceAll('"', '&quot;'))), 'x', 'detect im iframe selbst');
    assert.equal(await erkannt(rahmen(ACCEPT)), null, 'detect fehlt');
    assert.equal(await erkannt(ACCEPT, ohneDetect), 'x');
    assert.equal(await erkannt(rahmen(ACCEPT), ohneDetect), null, 'ohne detect nur im Hauptdokument');
    for (const versteckt of ['style="display:none"', 'style="visibility:hidden"', 'width="0" height="0" style="border:0"']) {
      assert.equal(await erkannt(container(rahmen(ACCEPT, versteckt))), null, versteckt);
    }

    await page.setContent(rahmen('<button>im iframe</button>') + '<button>Seite</button>', { waitUntil: 'load' });
    assert.equal(await (await findVisible(page, 'button')).button.innerText(), 'Seite');
    assert.equal(await countMatches(page, 'button'), 2);
    await assert.rejects(countMatches(page, '[[['));
  });
});

// Banner von einer fremden Domain; "Optionen" oeffnet die zweite Ebene in einem weiteren iframe.
const fremd = (req, pfad) => `http://localhost:${req.headers.host.split(':')[1]}${pfad}`;
const senden = (text, klasse) => `<button class="${klasse}" onclick="parent.postMessage('${text}','*')">${text}</button>`;
const seiten = {
  '/': (req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(`<h1>Seite</h1><button class="primary">Newsletter</button>
    <iframe width="0" height="0" style="border:0" srcdoc='${ACCEPT}'></iframe>
    <div id="sp_message_container_7"></div><script>
      const box = document.querySelector('#sp_message_container_7');
      const zeige = (pfad) => { box.innerHTML = '<iframe id="banner" width="400" height="200" src="' + pfad + '"></iframe>'; };
      addEventListener('message', (e) => {
        if (e.data === 'Optionen') return zeige('${fremd(req, '/ebene2')}');
        document.cookie = 'wahl=' + e.data;
        box.remove();
      });
      if (!document.cookie.includes('wahl=')) zeige('${fremd(req, '/ebene1')}');
    </script>`),
  '/ebene1': `<div class="message">${senden('Zustimmen', 'primary sp_choice_type_11')}${senden('Optionen', 'sp_choice_type_12')}</div>`,
  '/ebene2': `<div class="manager">${senden('Ablehnen', 'sp_choice_type_13')}</div>`,
};

test('Audit bedient den Banner im iframe, auch ueber die zweite Ebene', { timeout: 110_000 }, async () => {
  await mitServer(seiten, async (basis) => {
    const { code, out } = await starte('audit.js', ['--url', `${basis}/`, '--project', 'ci-browser/iframe']);
    assert.equal(code, 0, out);
    assert.match(out, /CMP erkannt: Sourcepoint/);
    assert.match(out, /Accept-Button geklickt/);
    assert.match(out, /Step 2 geklickt/);
    assert.doesNotMatch(out, /Kein Klick auf der Seite erkannt|manuell/);
    const report = readFileSync(out.match(/Report: (.+\.md)/)[1].trim(), 'utf-8');
    assert.match(report.split('## Post-Consent: Accept')[1], /wahl.*Zustimmen/);
    assert.match(report.split('## Post-Consent: Reject')[1], /wahl.*Ablehnen/);
  });
});

test('learn.js erfasst Klicks im iframe mit einem Selektor, der nur dort trifft', { timeout: 110_000 }, async () => {
  const ordner = mkdtempSync(join(tmpdir(), 'cmp-'));
  const datei = join(ordner, 'bibliothek.json');
  const klick = (seite) => [{ warte: 'Warte auf Klick' }, { seite, rahmen: '#banner' }, { warte: 'iframe' }, { karte: 'Verwenden' }];
  try {
    await mitServer(seiten, async (basis) => {
      const { code, out } = await starte('learn.js', ['--url', `${basis}/`, '--cmp', 'Im Rahmen', '--two-step-reject', '--library', datei], [
        ...klick('text=Zustimmen'), ...klick('text=Optionen'), ...klick('text=Ablehnen'), { warte: 'Detect-Selektor' }, { karte: 'Ja' },
      ]);
      assert.equal(code, 0, out);
      const { learnedAt, ...eintrag } = JSON.parse(readFileSync(datei, 'utf-8'))['im-rahmen'];
      assert.ok(learnedAt);
      assert.deepEqual(eintrag, {
        name: 'Im Rahmen', accept: '.primary.sp_choice_type_11', reject: '.sp_choice_type_13',
        rejectSteps: ['.sp_choice_type_12', '.sp_choice_type_13'], detect: ['#banner'], shadowDom: false, priority: 3,
      });
    });
  } finally {
    rmSync(ordner, { recursive: true });
  }
});
