// Bedient die Einblendungen des Tools wie ein Mensch: mit echten Mausklicks auf die sichtbare
// Position. Skript-Klicks ignorieren sie, und ihr Shadow DOM ist fuer Playwright-Locators zu.
//
// Als Modul importiert: klickeKarte() fuer Tests mit eigener Page. Per `node --import` vor einem
// Skript geladen: arbeitet die Schritte aus BEDIENUNG (JSON) im zuletzt geoeffneten Tab ab:
//   { warte: 'Text' }     bis eine Einblendung diesen Text zeigt
//   { karte: 'Text' }     Button mit diesem Text in Karte, Dialog oder Statusleiste
//   { seite: '#sel' }     Klick auf ein Element der Seite, mit rahmen: '#iframe' in diesem iframe
//   { tippe: 'text' }     Tastatureingabe
//   { oeffne: '/pfad' }   Navigation im Tab
//   { schliesse: true }   Tab schliessen
import { chromium } from '../../lib/playwright.js';

const wait = (ms) => new Promise(ok => setTimeout(ok, ms));
const textOf = (node) => (node.nodeType === 3 ? node.nodeValue : (node.children ?? []).map(textOf).join(''));

function* einblendungen(node) {
  const id = node.attributes?.[node.attributes.indexOf('id') + 1];
  if (node.attributes?.includes('id') && id.startsWith('__audit')) yield* node.shadowRoots ?? [];
  for (const kind of [...(node.children ?? []), ...(node.contentDocument ? [node.contentDocument] : [])]) yield* einblendungen(kind);
}

function* buttons(node) {
  if (node.nodeName === 'BUTTON') yield node;
  for (const kind of node.children ?? []) yield* buttons(kind);
}

// Waehrend ein Tab laedt oder schliesst, kann eine CDP-Anfrage ohne Antwort bleiben.
const mitDom = (page, fn) => Promise.race([
  leseDom(page, fn),
  wait(5000).then(() => { throw new Error('Tab antwortet nicht'); }),
]);

async function leseDom(page, fn) {
  const cdp = await page.context().newCDPSession(page);
  try {
    const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
    return await fn(cdp, [...einblendungen(root)]);
  } finally {
    await cdp.detach().catch(() => {});
  }
}

/** Sichtbarer Text aller Einblendungen. */
export const kartenText = (page) => mitDom(page, (_cdp, roots) => roots.map(textOf).join('\n'));

export async function klickeKarte(page, text, { timeout = 15_000 } = {}) {
  for (const ende = Date.now() + timeout; Date.now() < ende; await wait(100)) {
    const ziel = await mitDom(page, async (cdp, roots) => {
      const button = roots.flatMap(r => [...buttons(r)]).find(b => textOf(b).includes(text) && !b.attributes.includes('disabled'));
      return button && (await cdp.send('DOM.getBoxModel', { backendNodeId: button.backendNodeId })).model.content;
    }).catch(() => null);
    if (!ziel) continue;
    await page.mouse.click((ziel[0] + ziel[4]) / 2, (ziel[1] + ziel[5]) / 2);
    return;
  }
  throw new Error(`Kein klickbarer Button "${text}" gefunden`);
}

const SCHRITT_LIMIT = 120_000;
const schritte = JSON.parse(process.env.BEDIENUNG || '[]');
if (schritte.length) {
  const tabs = [];
  const launch = chromium.launch.bind(chromium);
  chromium.launch = async (options) => {
    const browser = await launch(options);
    const newContext = browser.newContext.bind(browser);
    browser.newContext = async (o) => {
      const context = await newContext(o);
      context.on('page', (page) => tabs.push(page));
      return context;
    };
    return browser;
  };
  const bediene = async ({ warte, karte, seite, rahmen, tippe, oeffne, schliesse }) => {
    const tab = tabs.filter(t => !t.isClosed()).at(-1);
    if (!tab) throw new Error('kein Tab');
    if (warte && !(await kartenText(tab)).includes(warte)) throw new Error('noch nicht da');
    if (karte) await klickeKarte(tab, karte, { timeout: 1000 });
    if (seite) {
      // Nur das Warten wiederholen: Ein Klick mit knappem Timeout kann trotz Fehler schon gewirkt haben.
      const ziel = (rahmen ? tab.frameLocator(rahmen) : tab).locator(seite);
      await ziel.click({ timeout: 1000, trial: true });
      await ziel.click();
    }
    if (tippe) await tab.keyboard.type(tippe);
    if (oeffne) await tab.goto(new URL(oeffne, tab.url()).href);
    if (schliesse) await tab.close();
  };
  (async () => {
    for (const schritt of schritte) {
      // Der naechste Schritt gelingt erst, wenn das Skript so weit ist.
      let grund = 'keine Antwort';
      const limit = setTimeout(() => {
        console.error(`  [Bediener] Abbruch, Schritt gelingt nicht: ${JSON.stringify(schritt)} (${grund})`);
        process.exit(1);
      }, SCHRITT_LIMIT);
      for (;;) {
        try { await bediene(schritt); break; } catch (err) { grund = err.message.split('\n')[0]; await wait(200); }
      }
      clearTimeout(limit);
      console.log(`  [Bediener] ${JSON.stringify(schritt)}`);
      await wait(500);
    }
  })();
}
