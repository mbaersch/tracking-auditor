# Tracking Auditor

Node.js-Toolkit zur automatisierten Analyse von Tracking-Setups auf Websites. Erfasst dataLayer-Events, Netzwerk-Requests, Cookies und localStorage in verschiedenen Consent-Zustaenden und generiert strukturierte Markdown-Reports.

Vier Hauptfunktionen:

1. **[CMP einlernen](#1-cmp-einlernen)** -- Consent-Banner-Selektoren interaktiv erfassen und speichern
2. **[Audit durchfuehren](#2-audit-durchfuehren)** -- Tracking-Setup einer Website analysieren (Pre-Consent, Post-Accept, Post-Reject, E-Commerce)
3. **[Tracking-Vergleich](#3-tracking-vergleich-comparejs)** -- Zwei Setups gegeneinander vergleichen (z.B. Live vs. sGTM)
4. **[Asynchroner Flow-Vergleich](#4-asynchroner-flow-vergleich-har-basiert)** -- Einen Checkout-Flow ueber die Zeit vergleichen (Baseline vorher, Delta nachher), inkl. PII-Nachweis pro Vendor

Die CMP-Bibliothek erkennt aktuell **123 Consent-Banner und CMPs** automatisch (Accept/Reject-Selektoren in [`cmp-library.json`](cmp-library.json)) -- siehe [Changelog](#changelog) zum Wachstum.

Beispiel-Reports: [Audit-Report](examples/audit-example-report.md) | [Tracking-Vergleich](examples/compare-example-report.md)


## Voraussetzungen

- **Node.js** ab Version 22
- **Playwright** mit Chromium, **global** installiert; `NODE_PATH` muss auf das globale `node_modules` zeigen

```bash
npm install -g playwright
npx playwright install chromium
# NODE_PATH setzen, z.B. auf die Ausgabe von: npm root -g
```

Das Projekt hat keine lokalen Abhängigkeiten. Playwright wird über [`lib/playwright.js`](lib/playwright.js) per `require` geladen, weil ES-Module-Imports `NODE_PATH` ignorieren.

## Aufbau

```
audit.js          Automatisierter Audit-Runner (Consent + E-Commerce)
compare.js        Tracking-Vergleich zwischen zwei URLs (Live vs. Staging)
flow-analyze.js   HAR eines Checkout-Flows auswerten -> Snapshot + Report
flow-delta.js     Zwei Flow-Snapshots ueber die Zeit vergleichen (Baseline vs. nachher)
flow-recorder.js  Flow live aufzeichnen (Playwright, Phasen-Overlay) -- Alternative zum HAR-Weg
flow-lib.js       Gemeinsame Analyse-/Report-Logik fuer flow-analyze und flow-recorder
pii-lib/          Vendored PII/Event-Parser (Snapshot aus der Tracking-Auditor-Extension)
abgleich/         Abgleich der Dienst-Erkennung mit Extension, EC Data Validator und Stage in a Box
learn.js          CMP-Selektoren einsammeln und in cmp-library.json speichern
browser-ui.js     Browser-Overlay-Komponenten (Dialoge, Status Bar, Click-Prompts)
cmp-library.json  Datenbank bekannter CMP-Selektoren (accept/reject, ~123 CMPs)
tracking-vendors.json  Datenbank bekannter Tracking-Produkte (Scripts, Endpoints, Domains)
test/             Tests (node --test) mit Report-Baselines, Browser-Test unter test/browser/
test-pages/       Testseiten mit statischem Server (z.B. CSP-Testseite)
lib/              Gemeinsame Module: Overlay-Technik, Request-Collector, Klassifizierung, Consent Mode, HAR-Export, Schwaerzung
reports/          Ablageort fuer generierte Reports (lokal, nicht im Repo)
```

## Verwendung

### 1. CMP einlernen

Bevor ein Audit laeuft, muss die Consent Management Platform (CMP) der Zielseite bekannt sein. `learn.js` oeffnet einen sichtbaren Browser und erkennt die Accept/Reject-Selektoren interaktiv:

```bash
# Nur URL ist Pflicht -- CMP-Name wird am Ende abgefragt
node learn.js --url https://example.com

# CMP-Name kann auch direkt angegeben werden
node learn.js --url https://example.com --cmp "Usercentrics"
```

| Parameter | Pflicht | Beschreibung |
|-----------|---------|-------------|
| `--url` | ja | Seite, auf der der Banner erscheint |
| `--cmp` | nein | Name fuer die Bibliothek, sonst wird er am Ende abgefragt |
| `--two-step-reject` | nein | Ablehnen liegt erst auf der zweiten Ebene des Banners |
| `--library` | nein | Andere Bibliotheksdatei statt `cmp-library.json`, z.B. zum Ausprobieren (nur `learn.js`, Audits nutzen immer `cmp-library.json`) |
| `--terminal` | nein | Eingaben im Terminal statt im Browser |

**Ablauf:**

![learn.js: Click-Prompt fuer Accept-Button](images/learn-click-prompt.png)

1. Browser oeffnet die URL
2. Ein Overlay am unteren Rand zeigt Anweisungen -- du klickst den Accept-Button auf der Seite
3. Das Script ermittelt einen Selektor, der nur diesen Button trifft, und zeigt ihn zur Bestaetigung an. Danach prueft es ihn auf der neu geladenen Seite: Wechselt z.B. eine ID bei jedem Aufruf, fragt es nach einem stabilen Selektor

![learn.js: Erkannter Selektor zur Bestaetigung](images/learn-selector-result.png)
4. Liegt der Banner in einem iframe, wird er genauso angeklickt. Bei Shadow DOM CMPs: schwebende Hint-Card (kein Overlay) -- Seite bleibt fuer DevTools zugaenglich, Selektor wird manuell eingegeben und live validiert

![learn.js: Shadow DOM Hint Card](images/learn-shadow-dom-hint.png)
5. Frisches Browserfenster ohne Cookies, dann Reject-Button. Bei Shadow DOM wird interaktiv gefragt, ob der Reject-Button direkt sichtbar ist oder ein Zwischenschritt noetig ist (Two-Step). Bietet der Banner keine Ablehnung an, das per **Keine Ablehnung möglich** bestaetigen: Der Eintrag bekommt `"reject": null` und `"acceptOnly": true`

![learn.js: Two-Step Reject Abfrage](images/learn-two-step-reject.png)
6. **Library-Matching:** Passt ein vorhandener Eintrag zum Banner auf der Seite, kann er stattdessen verwendet werden
7. **Detect-Selektoren:** Automatischer Vorschlag von Container-IDs (z.B. `#usercentrics-root`) aus der DOM-Umgebung des Accept-Buttons, mit Bestaetigung/Anpassung/Skip
8. CMP-Name und Priority abfragen (kombinierter Dialog; Priority 1-9, Default 3 = normal)
9. Alle Selektoren werden in `cmp-library.json` gespeichert. Wird ein Eintrag ueberschrieben, bleiben Priority, Quelle und Notiz erhalten, sofern nicht neu angegeben

Die Interaktion findet komplett im Browser-Overlay statt. Mit `--terminal` laeuft derselbe Ablauf ueber Eingaben im Terminal; geklickt wird weiterhin im Browser.

### 2. Audit durchfuehren

**Nur Consent-Check:**

```bash
node audit.js --url https://example.com --project mein-projekt
```

**E-Commerce automatisch (URLs/Selektoren vorab bekannt):**

```bash
node audit.js \
  --url https://example.com \
  --project mein-projekt \
  --category /kategorie/schuhe \
  --product /produkt/sneaker-xyz \
  --add-to-cart ".add-to-cart-btn" \
  --view-cart /warenkorb \
  --checkout /kasse
```

**E-Commerce interaktiv (ohne Vorbereitung):**

```bash
node audit.js --url https://example.com --project mein-projekt --ecom
```

Im interaktiven Modus navigierst du selbst durch den Shop. Eine schwebende Card fuehrt durch 5 Schritte (Kategorie, PDP, Add-to-Cart, Warenkorb, Checkout). "Audit abschliessen" beendet den E-Commerce-Pfad vorzeitig -- es wird ausgewertet, was erhoben wurde.

### Parameter

| Parameter | Pflicht | Beschreibung |
|-----------|---------|-------------|
| `--url` | ja | Startseite URL |
| `--project` | ja | Projektname, bestimmt Report-Pfad (Ordner unter `reports/`) |
| `--cmp` | nein | CMP-Name oder Schluessel aus `cmp-library.json`, ueberspringt Auto-Erkennung |
| `--disable-sw` | nein | Service Worker der Seite vor dem Consent deregistrieren (nicht im Reject-Durchlauf) |
| `--ecom` | nein | Interaktiver E-Commerce-Modus (manuell navigieren) |
| `--no-payload-analysis` | nein | Deep Analysis deaktivieren (CSP-Violations, Payload-Analyse, Stape-Decode) |
| `--har` | nein | HAR-Datei mit allen Requests exportieren (neben dem Report, [geschwaerzt](#datenschutz-und-sicherheit)) |
| `--cookie` | nein | `name=value`, vor dem ersten Aufruf gesetzt (mehrfach möglich), z. B. ein Freischalt-Cookie für das Tracking |
| `--category` | nein | Kategorie-URL (aktiviert automatischen E-Commerce-Pfad) |
| `--product` | nein | Produkt-URL |
| `--add-to-cart` | nein | CSS-Selektor fuer Add-to-Cart-Button |
| `--view-cart` | nein | Warenkorb-URL |
| `--checkout` | nein | Checkout-URL |

## Audit-Phasen

Eine rote Status Bar im Browser zeigt den aktuellen Fortschritt in Echtzeit. Sie laesst Klicks auf darunterliegende Elemente durch und wird unter dem Mauszeiger durchscheinend; nur ihre Buttons und der Griff links (zum Verschieben) nehmen Klicks an.

![CMP-Erkennung mit StatusBar und Dropdown](images/cmp-detection-statusbar.png)

![CMP erkannt: Statusbar-Bestaetigung](images/cmp-detected.png)

1. **CMP-Erkennung** -- Alle Eintraege der Bibliothek werden gleichzeitig geprueft: Der Accept-Button muss auf der Seite oder in einem sichtbaren iframe zu sehen sein und, falls hinterlegt, ein `detect`-Selektor treffen. Bei mehreren Treffern gewinnt der mit `detect`-Treffer, dann die kleinere `priority`. Ohne Treffer scrollt der Audit etwas und prueft noch einmal, danach laesst sich die CMP in der Status Bar auswaehlen oder in den manuellen Modus wechseln.
2. **Pre-Consent** -- dataLayer, Third-Party-Requests, Consent Mode (gcs/gcd), Cookies, localStorage, SST-Erkennung
2b. **Deep Analysis** (nach jeder Phase, sofern nicht `--no-payload-analysis`) -- CSP-Violations sammeln (blockierte Tracking-Requests), Stape Custom Loader Transport dekodieren (Base64-codierte Google-URLs; beim Loader v2.1 zusaetzlich per XOR verschleiert, Schluessel aus dem Dateinamen), TAGGRS Custom Loader Transport erkennen (AES-verschluesselter Envelope -- nur Existenznachweis, keine Entschluesselung), Enhanced Conversions / Dynamic Remarketing / Meta CAPI aus Request-Payloads erkennen
3. **Post-Accept** -- CMP Accept klicken, Diffs gegenueber Pre-Consent erfassen
4. **E-Commerce** (optional) -- Automatisch (`--category`) oder interaktiv (`--ecom`). Pro Schritt: dataLayer + Requests + Consent Mode + Cookie/localStorage-Diff
5. **Post-Reject** -- Komplett neuer Browser, Reject klicken, Diffs erfassen. Je nach Eintrag in `cmp-library.json`:
   - eigener `reject`-Selektor oder `rejectSteps`: automatischer Klick
   - `acceptOnly: true` (CMP bietet keine Ablehnung): Der Durchlauf entfaellt, der Report weist Post-Reject als "nicht geprueft" aus
   - kein `reject`-Selektor und kein `acceptOnly`: manueller Modus fuer diesen Schritt
6. **Report** -- Markdown-Ausgabe nach `reports/<project>/audit-<host>-<YYYY-MM-DD-HHMM>.md`

### Manueller Modus

Wenn die CMP-Auto-Erkennung fehlschlaegt oder per "Manueller Modus" bzw. "Manuell übernehmen" uebersprungen wird, erscheint eine Consent Card:

![Consent Card fuer manuelle Consent-Bestaetigung](images/consent-card.png)

Die Card fordert zum manuellen Akzeptieren/Ablehnen auf der Seite auf. Nach dem Klick auf den CMP-Button wird per "Cookies akzeptiert" bzw. "Cookies abgelehnt" bestaetigt und der Audit laeuft weiter. Bietet der Banner keine Ablehnung an, im Reject-Schritt **Keine Ablehnung möglich** waehlen: Post-Reject wird dann nicht ausgewertet und im Report so ausgewiesen. Zwischen dem Klick im Banner und der Bestaetigung nichts anderes auf der Seite anklicken: Der letzte Klick trennt die Phasen. Es findet kein CMP-Lernprozess statt -- dafuer gibt es `learn.js`.

## Report-Inhalte

Der generierte Report enthaelt:

- **Zusammenfassung** -- Tracker-Uebersicht ueber alle Consent-Phasen, Consent Mode Status, TL;DR-Einzeiler fuer alle Findings
- **Consent Mode Verification** -- Prueft ob nach Accept ein gcs-Update erfolgt (G100 -> G1xx). Meldet ausserdem, wenn gcs schon vor der Einwilligung auf erteilt steht
- **Microsoft UET Consent Mode** -- `asc`-Wert jedes UET-Hits pro Phase (`D` = verweigert, `G` = erteilt). Sendet UET nach Reject nur Hits mit `asc=D` und entstehen keine UET-Cookies oder -Storage-Eintraege, gilt das nicht als Tracker trotz Reject
- **Pre-Consent** -- Tracking vor jeglicher Consent-Entscheidung (Verstoesse sofort erkennbar)
- **Post-Accept / Post-Reject** -- Diffs bei Cookies, localStorage, Requests, dataLayer
- **Server-Side Tagging** -- Erkennung von Custom GTM/gtag-Loadern und First-Party Collect Endpoints. Base64-getunnelte Hits (Stape Custom Loader) werden dekodiert und dem korrekten Produkt zugeordnet (GA4, Google Ads, Floodlight) -- in den Tracker-Tabellen als Richtung `sst-tunnel`. Der Loader v2.1 verschleiert seinen Parameter zusaetzlich per XOR; auch er wird dekodiert und im SST-Abschnitt als solcher benannt. GA4-Hits, die ohne Tunnel direkt an einen Server-Container auf der eigenen Domain gehen, erscheinen als Richtung `sst-collect` in den Tracker- und Consent-Mode-Tabellen. Google-Ads-Hits auf der eigenen Domain (Google Tag Gateway: `<pfad>/as/p/c/<id>/`, `<pfad>/as/d/ccm/conversion/<id>/`, `<pfad>/d/ccm/form-data/<id>`; sGTM) erscheinen als Richtung `first-party`. Verschluesselt getunnelte Transporte (**TAGGRS** Custom Loader) werden am Envelope-Fingerprint **erkannt** (Existenznachweis im SST-Abschnitt), aber nicht entschluesselt -- Detail-Parameter wie Events, IDs oder Consent-Mode-Status bleiben verborgen. Der **Stape Data Client** (eigenes JSON-Format des Stape Data Tags, `?v=2&event=<name>` mit gleichem `event_name` im Body) erscheint dort als Hinweis mit Host, Pfad und Event-Namen -- ein Transportformat, kein Dienst. JSON Client und walkerOS werden bewusst nicht erkannt: Ihr Format ist frei waehlbar, eine Erkennung bliebe lueckenhaft
- **E-Commerce-Pfad** -- dataLayer-Events und Tracker pro Schritt (Kategorie bis Checkout), inkl. Consent Mode Status pro Step
- **Produktdaten-Analyse** -- Format-Erkennung (GA4/UA/Proprietary), Konsistenz-Check ueber alle E-Commerce-Schritte, fehlende Events
- **CSP-Blockaden** (nur wenn die CSP etwas blockiert hat) -- blockierte Ressourcen mit Direktive und zugeordnetem Dienst, inkl. Inline-Skripten und `eval`. Blockierte Tracker zaehlen in den Tracker-Tabellen nicht als aktiv
- **Requests je Dienst** -- jeder Tracking-Request wird mit den Parsern unter `pii-lib/` ausgewertet (dieselben 17 Dienste wie im DevTools-Panel der Browser-Extension) und je Dienst und Phase verdichtet: Events, Wert und Waehrung, Transaktion, Artikel, Nutzerdaten (welche Felder, ob gehasht, teils oder ganz im Klartext -- nie die Werte) und das Consent-Signal des Requests (`gcs`/`gcd`, UET `asc`, Meta LDU, OpenAI). Google-Ads-Spiegelungen eines Signals (pagead, ccm, 1p-Kopien) zaehlen einmal. Damit faellt z.B. auf, wenn ein Pixel schon vor Consent gehashte E-Mail-Adressen sendet
- **Tracking Features** (nur wenn Findings vorhanden) -- Enhanced Conversions und Dynamic Remarketing (beide aus den GA4- und Google-Ads-Requests der Parser abgeleitet, inkl. gtag-Format `data=event;google_business_vertical;id`), Meta CAPI, Stape Custom Loader IDs. Warnt zusaetzlich, wenn die CSP per `form-action` oder `frame-src` den Formular-POST des Meta Pixels blockiert: Events ab 2048 Zeichen URL-Laenge (typisch Purchase mit Produktdaten) schickt das Pixel in Chrome nicht per Beacon, sondern per `<form>` in ein iframe an `facebook.com/tr` -- ohne Fallback, die Events gehen verloren, waehrend kleine Events wie PageView unauffaellig durchkommen
- **OpenAI Ads Pixel** (nur wenn ein Pixel gefunden wurde) -- eigener Abschnitt, weil das Pixel seine Events im POST-Body batcht und dabei mehr ueber sich verraet als andere: Pixel-ID, Events je Consent-Phase (mit Betrag in Minor Units korrekt umgerechnet), der vom Pixel selbst gemeldete Consent-Zustand, die vom SDK **verworfenen** Events samt Grund sowie die User-Daten aufgeschluesselt nach Herkunft -- also ob die Website einen Identifier bewusst uebergeben oder das SDK ihn per Automatic Advanced Matching selbst von der Seite gelesen hat

Beispiel-Report: [Audit-Report](examples/audit-example-report.md)

## Browser-UI

Alle interaktiven Elemente (Dialoge, Click-Prompts, Selektor-Eingabe) werden als Browser-Overlays direkt auf der Zielseite angezeigt:

- **Dialoge** sind per Drag verschiebbar, falls sie CMP-Banner verdecken
- **Click-Prompts** erscheinen als schwebende Card am unteren Rand ohne die Seite zu verdecken
- **E-Commerce-Prompts** fuehren durch die interaktiven Schritte
- **Status Bar** zeigt Phase, Fortschritt und, wenn keine CMP erkannt wurde, die CMP-Auswahl
- Alle Einblendungen ueberstehen Neuladen und Navigation. Wird das Browserfenster geschlossen, bricht das Script mit einer Meldung ab (der Flow-Recorder wertet das bis dahin Aufgezeichnete aus)
- Sie sind vom CSS und von der Content-Security-Policy der Seite unabhaengig und reagieren nur auf echte Klicks: Weder die Seite noch ihre iframes koennen einen Dialog beantworten

## Interaktiver E-Commerce-Modus

Mit `--ecom` laeuft der E-Commerce-Pfad ohne Vorbereitung. Du navigierst selbst, das Tool sammelt die Daten:

![E-Commerce Schritt: Kategorie-Seite](images/ecom-step-navigate.png)

| Schritt | Typ | Ablauf |
|---------|-----|--------|
| Kategorie-Seite | Navigate | Zur Kategorieseite surfen, "Schritt abschliessen" klicken |
| Produkt-Seite | Navigate | Zur PDP surfen, "Schritt abschliessen" klicken |
| Add-to-Cart | Click | "Bereit" klicken, dann den Warenkorb-Button auf der Seite -- der Klick wird automatisch erkannt |
| Warenkorb | Navigate | Zum Warenkorb surfen, "Schritt abschliessen" klicken |
| Checkout | Navigate | Zum Checkout surfen, "Schritt abschliessen" klicken |

Oeffnet sich eine Seite in einem neuen Tab (Link mit `target="_blank"` oder per Strg-/Mittelklick), erscheint die Schritt-Card auch dort. Wird der Schritt im neuen Tab abgeschlossen, verfolgt der Audit ab dann diesen Tab weiter.

![E-Commerce Schritt: Add-to-Cart Bereit](images/ecom-step-atc-ready.png)

![E-Commerce Schritt: Klick-Erkennung](images/ecom-step-atc-waiting.png)

**Add-to-Cart Besonderheiten:**
- Nach "Bereit" beginnt die Request-Phase des Schritts und ein dataLayer-Monkey-Patch
- Der naechste Klick auf der Seite wird automatisch als Add-to-Cart erkannt
- Falls der Klick eine Navigation ausloest (z.B. Redirect zum Warenkorb), werden dataLayer-Events von _beiden_ Seiten erfasst: die Events vor der Navigation (per Monkey-Patch) und die Events auf der neuen Seite

"Audit abschliessen" beendet den E-Commerce-Pfad vorzeitig, einzelne Schritte lassen sich nicht ueberspringen. Der Report enthaelt nur die Schritte, die tatsaechlich durchlaufen wurden.

### 3. Tracking-Vergleich (compare.js)

Vergleicht Tracking-Setups zwischen zwei URLs (z.B. Live vs. Staging, Standard-GTM vs. sGTM Custom Loader):

```bash
node compare.js --url-a https://example.com/ --url-b https://example.com/staging --project example_com \
  --label-a "Live" --label-b "sGTM Staging"
```

| Parameter | Pflicht | Default | Beschreibung |
|-----------|---------|---------|--------------|
| `--url-a` | ja | - | Erste URL (Referenz/Live) |
| `--url-b` | ja | - | Zweite URL (Staging/Test) |
| `--project` | ja | - | Projektname |
| `--label-a` | nein | Host A | Anzeigename Seite A |
| `--label-b` | nein | Host B | Anzeigename Seite B |
| `--post-consent-wait` | nein | 5000 | Wartezeit nach Consent (ms) |

![Tracking-Vergleich: Consent-Bestaetigung per Card](images/compare-consent-card.png)

Der Browser oeffnet sich sequenziell (erst Seite A, dann Seite B) mit isolierten Kontexten. Der Consent-Button ist anfangs deaktiviert und wird erst nach dem load-Event + 3 Sekunden freigeschaltet, damit die Pre-Consent-Requests vollstaendig sind. Erst im Banner der Website zustimmen, dann in der Floating Card bestaetigen: Als Grenze zwischen Pre- und Post-Consent gilt der letzte Klick auf der Seite vor der Bestaetigung, dazwischen also nichts anderes anklicken. Der Report enthaelt einen **Consent Mode Vergleich** (Advanced vs. Basic, gcs/gcd-Flags pre- und post-consent) und fuer beide Seiten die Tabelle **Requests je Dienst** (Events, Werte, Nutzerdaten je Phase, wie im Audit-Report). Output: Markdown-Report + 2 HAR-Files in `reports/<project>/`.

Beispiel-Report: [Tracking-Vergleich](examples/compare-example-report.md)

### 4. Asynchroner Flow-Vergleich (HAR-basiert)

Waehrend `compare.js` zwei URLs **synchron in einem Lauf** vergleicht, dient der Flow-Vergleich dem **Vorher/Nachher ueber die Zeit** (z.B. GTM-/Consent-/Server-Side-Umstellung): Baseline jetzt aufzeichnen, nach der Umstellung erneut, dann das Delta bestimmen. Der Schwerpunkt liegt auf einem **mehrstufigen Checkout-Flow** (Startseite -> Produkt -> Warenkorb -> Checkout -> Adresse) und dem **Nachweis, welche personenbezogenen Felder (E-Mail, Telefon, Name, Adresse) an welchen Vendor** gehen -- inklusive gehashter Formen (Meta/TikTok Advanced Matching, GA4/Ads Enhanced Conversions).

Die PII-/Event-Erkennung nutzt die vendored Parser unter `pii-lib/` (Snapshot aus der separaten Tracking-Auditor-Browser-Extension). Wie Parser, Vendor-Library und die Schwesterprojekte abgeglichen werden, steht in [abgleich/README.md](abgleich/README.md). Abgedeckt sind 18 Dienste: GA4, Meta, Microsoft UET, TikTok, Pinterest, Google Ads, Floodlight, LinkedIn, Reddit, Snapchat, HubSpot, Criteo, Taboola, Outbrain, Awin, OpenAI, Seznam SEM, JENTIS -- damit derselbe Umfang wie im DevTools-Panel der Extension. Dienste ohne dedizierten Parser (GTM, Google Tag, AdSense, Clarity, Hotjar, Piwik PRO, Matomo) werden ueber `tracking-vendors.json` als Praesenz erkannt.

Vier Parser (GA4, Meta, Google Ads, UET) bekommen zusaetzlich die URL der auditierten Seite und erkennen damit **First-Party-Transporte per eTLD+1-Vergleich**. Ohne diese Angabe kann kein Request als `first-party` gelten -- eine Klassifikation nach blosser URL-Form wuerde sonst Google-eigene Hosts wie `stats.g.doubleclick.net` faelschlich als eigenes Setup ausweisen.

Ein einzelner Request kann dabei **mehrere Events** liefern: das OpenAI-Pixel buendelt mehrere Events in einen POST. Jedes Event wird einzeln ausgewertet, damit im Batch mitgeschickte Identifier nicht verloren gehen.

**Empfohlener Weg -- HAR selbst aufnehmen und auswerten:**

```bash
# 1) HAR im eigenen Browser aufnehmen: DevTools -> Network -> "Preserve log" AN
#    -> Funnel durchklicken (bis Adresseingabe, kein Kaufabschluss)
#    -> "Save all as HAR with content"
# 2) Auswerten -> Snapshot + Report
node flow-analyze.js --har pfad/zur/baseline.har --project example_com --label baseline --url https://example.com/

# 3) Nach der Umstellung dasselbe erneut
node flow-analyze.js --har pfad/zur/nachher.har --project example_com --label post-change --url https://example.com/

# 4) Delta zwischen beiden Snapshots
node flow-delta.js \
  --baseline reports/example_com/flow-example_com-baseline-<ts>-snapshot.json \
  --current  reports/example_com/flow-example_com-post-change-<ts>-snapshot.json \
  --project example_com
```

| Tool | Parameter | Pflicht | Beschreibung |
|------|-----------|---------|--------------|
| `flow-analyze.js` | `--har` | ja | Pfad zur HAR-Datei (DevTools-Export) |
| | `--project` | ja | Projektname (Report-Pfad) |
| | `--label` | ja | Lauf-Label, z.B. `baseline` / `post-change` |
| | `--url` | nein | Shop-Start-URL (bestimmt First-Party-Domain; sonst aus HAR ermittelt) |
| `flow-delta.js` | `--baseline` | ja | Snapshot-JSON des Vorher-Laufs |
| | `--current` | ja | Snapshot-JSON des Nachher-Laufs |
| | `--project` | ja | Projektname (Report-Pfad) |
| `flow-recorder.js` | `--url` / `--project` / `--label` | ja | Live-Aufnahme statt HAR (Phasen-Overlay im Browser) |
| | `--headless` | nein | Ohne sichtbaren Browser; nur fuer automatisierte Tests, denn die Aufnahme wird im Browser bedient |

**Ausgabe je Lauf:** `flow-<host>-<label>-<ts>-snapshot.json` (delta-freundliche Analyse, dauerhafte Grundlage fuer `flow-delta.js`), ein `-report.md` (Einzelreport) und das [geschwaerzte](#datenschutz-und-sicherheit) HAR. Der Delta-Report hebt neue/entfallene Tracker, **PII-Aenderungen pro Vendor**, Consent-Signale (`gcs`-Verteilung, G100-Pings) sowie Container-/Server-Side-Wechsel hervor.

**Zur Consent-Einordnung:** Ein Request-Snapshot kann Basic vs. Advanced Consent Mode **nicht** sicher bestimmen -- das ist eine zeitliche Frage (feuern Pings vor der Consent-Interaktion?). Die Reports melden daher nur Fakten (`gcs`-Werte, Zahl der G100-Pings), kein Verdict. Fuer eine echte Basic/Advanced-Beurteilung den Flow ab Erstaufruf inkl. Consent-Interaktion aufnehmen (z.B. mit `flow-recorder.js`).

## Tracking-Vendor-Library (`tracking-vendors.json`)

Zentrale Datenbank bekannter Tracking-Produkte -- analog zur `cmp-library.json` fuer CMPs. Wird von `audit.js`, `compare.js` und den `flow-*`-Tools automatisch geladen.

> Viele Endpunkt-Signaturen sowie der PII-/Event-Parser (`pii-lib/`) stammen aus der [Tracking Auditor Browser-Extension](https://www.markus-baersch.de/tracking-auditor-extension.html) -- dem Schwesterprojekt, das dieselben Requests live im DevTools-Panel erkennt und aufschluesselt (inkl. Stape-/TAGGRS-Transport-Decode). Neue Vendor-Signaturen aus der Extension werden hierher destilliert.

### Inhalt

Jeder Eintrag beschreibt ein Tracking-Produkt mit:

- **vendor / product / category** -- z.B. "Google" / "Google Analytics 4" / "analytics"
- **scripts** -- URL-Patterns fuer eingehende Script-Loads (z.B. `googletagmanager.com/gtag/js` mit `?id=G-*`)
- **endpoints** -- URL-Patterns fuer ausgehende Tracking-Requests (z.B. `google-analytics.com/g/collect`) mit optionaler Request-Typ-Klassifizierung (pageview, event, conversion)
- **domains** -- Fallback-Domains fuer Zuordnung wenn kein Script/Endpoint-Pattern matcht

Ein Pattern beginnt mit dem Host (Subdomains eingeschlossen) und gilt als Praefix. Mit fuehrendem `/` gilt es irgendwo im Pfad, unabhaengig vom Host. `"exact": true` laesst nach dem Pattern nur `/` oder das Pfadende zu (`facebook.com/tr`, aber nicht `facebook.com/translations`).

Aktuell 25 Produkte: GA4, Google Ads, Floodlight, Google Tag, GTM, AdSense, Meta Pixel, Facebook SDK, TikTok Pixel, Pinterest Tag, LinkedIn Insight, Microsoft Ads, Microsoft Clarity, Criteo, Taboola, Outbrain, Hotjar, Piwik PRO, Matomo, HubSpot, Awin, Reddit Pixel, Snapchat Pixel, OpenAI Ads Pixel, Seznam Event Measurement (SEM).

Requests an die eigene Domain (inkl. Subdomains) werden grundsaetzlich nicht ueber die Library zugeordnet. Matomo wird trotzdem auf drei Wegen erkannt: Matomo Cloud, Instanzen auf fremden Hosts mit Standardpfaden (`matomo.js`/`piwik.js`, `matomo.php`/`piwik.php`, Tag-Manager `js/container_*.js`) und selbst gehostete Instanzen auf der eigenen Domain anhand der Pflichtparameter der Tracking-API (`idsite` + `rec=1`), auch bei umbenannten Pfaden. Letztere erscheinen mit Richtung `first-party`. Hits, die ihre Parameter nur im POST-Body tragen, bleiben auf der eigenen Domain unerkannt.

### Neuen Vendor hinzufuegen

Neuen JSON-Eintrag mit folgendem Schema anlegen:

```json
"mein-vendor": {
  "vendor": "Vendor Name",
  "product": "Produkt Name",
  "category": "analytics|advertising|retargeting|session-recording|native-ads|tag-management|marketing-automation|social-media",
  "scripts": [{ "pattern": "domain.com/script.js" }],
  "endpoints": [{ "pattern": "domain.com/collect", "type": "event" }],
  "domains": ["domain.com"]
}
```

### Report-Format

Die Tracker-Tabellen in Reports zeigen produktgenaue Details:

| Spalte | Beschreibung |
|--------|-------------|
| **Produkt** | Konkretes Tracking-Produkt (z.B. "Google Analytics 4", nicht nur "Google") |
| **Kategorie** | Funktionale Kategorie (analytics, advertising, session-recording, ...) |
| **Richtung** | `script` (geladen), `request`/`domain` (direkt gesendet), `sst-tunnel` (First-Party getunnelt via Stape Custom Loader) `sst-collect` (GA4-Hit direkt an einen Server-Container auf der eigenen Domain, `server_container_url`) oder `first-party` (selbst gehostetes Matomo auf der eigenen Domain, erkannt an `idsite` + `rec=1`, oder Google Ads auf der eigenen Domain, z.B. ueber ein Google Tag Gateway) |
| **Typen** | Request-Klassifizierung (pageview, event, click, conversion, remarketing) |

Nicht erkannte Third-Party-Requests werden als "Sonstige Third-Party" gefuehrt.

## Claude Code Skills

Dieses Projekt bringt vier [Claude Code Skills](https://docs.anthropic.com/en/docs/claude-code/skills) mit, die das Toolkit per natuerlicher Sprache nutzbar machen:

### tagging-audit

Startet einen Tracking-Audit. Normalfall: nur die URL angeben, alles andere laeuft automatisch.

```
"Mach einen Tagging-Audit von somedomain.com"
"Audit example.com mit E-Commerce"
```

### tracking-compare

Vergleicht Tracking-Setups auf zwei URLs (z.B. Live vs. Staging, Standard-GTM vs. sGTM).

```
"Vergleiche das Tracking auf www.example.com mit stagingexample.com"
"Live vs. sGTM Vergleich fuer example.com mit example.com/testpage"
```

### flow-compare

Asynchroner Vorher/Nachher-Vergleich eines Checkout-Flows aus HAR-Dateien, mit PII-Nachweis pro Vendor.

```
"Werte das HAR baseline.har als Flow-Baseline fuer example.com aus"
"Bestimme das Delta zwischen der Baseline und dem Nachher-Lauf fuer example.com"
```

### cmp-learn

Lernt eine neue CMP ein (Accept/Reject-Selektoren) und speichert sie in der Library.

```
"Lerne die CMP auf example.com ein"
"Lerne die CMP 'Usercentrics' auf example.com ein"
```

Die Skills liegen in `.claude/skills/` und werden von Claude Code automatisch erkannt.

## Tests
Bei jedem Push und Pull Request laufen in GitHub Actions (`.github/workflows/tests.yml`) drei getrennte Jobs:

| Job | Befehl | Was geprueft wird |
|---|---|---|
| `tests` | `npm test` | Klassifizierung, Tunnel-, CSP- und Consent-Auswertung, Regeln fuer `cmp-library.json`, dazu Report-Baselines: synthetische Requests (aus `abgleich/referenz-requests.json`) durchlaufen die Analyse von Audit, Vergleich und Flow-Vergleich, der Markdown-Report wird mit `test/baselines/*.md` verglichen. Dazu Schwaerzung und Maskierung. Ohne Browser. |
| `browser` | `npm run test:browser` | Echte Laeufe gegen die Seiten in `test-pages/`, ausgeliefert von `test-pages/server.mjs`: Audit mit CMP-Auto-Erkennung (Fakecentrics), Accept/Reject-Klick und CSP-Blockaden im Report, Banner ohne Ablehnung, Phasen-Grenze am Klick, Ladefehler, CMP einlernen, Banner in iframes, gueltige Selektoren in der CMP-Bibliothek, Flow-Recorder, Report und HAR ohne Geheimnisse. Braucht Playwright und unter Linux ein virtuelles Display (`xvfb-run`). |
| `abgleich` | siehe [abgleich/README.md](abgleich/README.md) | Dienst-Erkennung gegen Extension, EC Data Validator und Stage in a Box |

Aendert sich ein Report gewollt, die Baselines mit `npm run test:baseline` neu schreiben und den Diff unter `test/baselines/` pruefen, bevor er committet wird. Eine Aenderung an den Referenz-Requests des Abgleichs veraendert auch die Baselines.

Die Testseiten lassen sich lokal mit `node test-pages/server.mjs` (Port 4174) aufrufen.

## Hinweise

- Der Browser laeuft sichtbar, weil er bedient wird
- Der Reject-Durchlauf nutzt einen komplett separaten Browser-Prozess
- Chromium startet mit Sandbox. Als root und in Containern ohne unprivilegierte Namespaces ist sie nicht verfuegbar, dann warnt das Script und startet ohne. Unbekannte Seiten besser nicht als root pruefen
- Service Worker koennen dazu fuehren, dass Requests nicht erfasst werden (gtag nutzt SW wenn verfuegbar). Mit `--disable-sw` werden die der Seite deregistriert. Unter **Hinweise** nennt der Report auch Service Worker, die erst nach dem Consent oder aus einem iframe geladen wurden (z.B. vom Google-Tag)
- Auf Windows mit Git Bash werden relative URL-Pfade (z.B. `/kategorie/`) manchmal zu lokalen Pfaden umgeschrieben. Das Script erkennt und korrigiert das automatisch, alternativ volle URLs verwenden oder `MSYS_NO_PATHCONV=1` setzen

## Datenschutz und Sicherheit

Reports und HAR-Dateien werden oft weitergegeben. Zugangsdaten und Klartext werden deshalb vor dem Schreiben durch `REDACTED` ersetzt, E-Mail-Adressen durch `redacted@example.invalid`. Ausgewertet wird immer das Original, an den Befunden aendert sich nichts.

| Was | Behandlung |
|-----|------------|
| Zugangsdaten in URLs (`user:passwort@`), Header wie `Authorization`, Parameter und Felder wie `token`, `password`, `api_key`, `gtm_auth`, JWTs | geschwaerzt |
| Cookies | Werte geschwaerzt bei `httpOnly`, Session- und Token-Namen sowie `--cookie`; in Headern immer. Tracking-Cookies wie `_ga` bleiben im Report lesbar |
| E-Mail, Telefon, Vor-/Nachname, Strasse, Geburtsdatum, IBAN im Klartext | geschwaerzt, der Feldname bleibt. Gehashte Werte bleiben erhalten |
| Antwort-Inhalte im HAR | entfallen |

Ein geschwaerztes HAR laesst sich mit `flow-analyze.js` erneut auswerten: Das Feld bleibt als Klartext-Versand erkennbar. `flow-analyze.js` legt eine geschwaerzte Kopie des uebergebenen HAR ab, **das Original aus den DevTools bleibt unveraendert** und sollte nicht weitergegeben werden.

**Grenzen:** Erkannt wird anhand von Feldnamen und Mustern. In kodierten Payloads (z.B. Base64 beim Stape-Loader, gzip) und in ungewoehnlich benannten Feldern kann Klartext stehen bleiben, ebenso pseudonyme IDs (`cid`, `_fbp`). Vor der Weitergabe deshalb pruefen.

Inhalte der Website sind im Report maskiert (kein HTML, keine eingeschleusten Bilder oder Linktexte, keine zerlegten Tabellen) und begrenzt: dataLayer 20.000 Zeichen je Eintrag und 200.000 je Abschnitt, localStorage 200 Zeilen, Request-Bodies im HAR 1 MB. Kuerzungen sind vermerkt. `--project` muss unter `reports/` liegen, Unterordner sind erlaubt.

## Changelog

### 2027-01-02 -- Consent-Banner in iframes
- CMPs, die ihren Banner in einem iframe zeigen (z.B. Sourcepoint), werden jetzt erkannt und im Audit automatisch bedient, auch wenn das iframe von einer fremden Domain kommt oder die zweite Ebene in einem weiteren iframe liegt. Bisher blieb nur der manuelle Modus.
- Versteckte iframes zaehlen nicht. Treffer in iframes gelten nur mit passendem `detect`-Selektor (im iframe oder in der Seite darum), weil iframes auch Anzeigen und fremde Widgets enthalten.
- **`learn.js`** erfasst Klicks in iframes und speichert dafuer nur Selektoren, die ausserhalb nichts treffen.

### 2026-12-29 -- Seznam SEM: Events, Werte, Nutzerdaten
`pii-lib/` liest jetzt auch Seznam Event Measurement (Parser aus der Extension, Beitrag von František Bujnovský). Unter **Requests je Dienst** und im Flow-Report stehen damit die Events aus dem POST-Body, Wert, Bestellnummer, Artikel, Nutzerdaten samt Hash-Status und das Consent-Signal. Bisher war SEM nur an der URL erkennbar.

### 2026-12-25 -- Parser aus der Extension uebernommen
- **Meta:** Unverschluesselt gesendete Nutzerdaten (z.B. `ud[em]=name@example.com`) erscheinen als "Klartext", bisher als "gehasht". Leere Felder zaehlen nicht mehr als Nutzerdaten.
- **LinkedIn / Multipart:** Manipulierte Request-Bodies koennen Speicher und Rechenzeit nicht mehr ueberlasten (Entpacken endet bei 5 MB).

### 2026-12-24 -- CMP einlernen und erkennen
- **`learn.js`** speichert nur noch Selektoren, die genau den geklickten Button treffen und nach dem Neuladen der Seite noch gelten. IDs und Klassen mit Sonderzeichen (z.B. Tailwind) ergaben bisher ungueltige Selektoren. Von Hand eingegebene Selektoren mit mehreren Treffern bekommen eine Warnung.
- Der Abgleich mit vorhandenen Eintraegen prueft den Banner auf der Seite statt aehnlicher Selektortexte und fragt nicht mehr fuer jeden zufaelligen Treffer nach. Neu: `--library`.
- **Auto-Erkennung:** Hat ein Eintrag `detect`-Selektoren, muss einer davon treffen. Bisher genuegte bei einem einzelnen Treffer der Accept-Selektor, bei allgemeinen Klassen wie `.accept-all` konnte der Audit so den falschen Button klicken. Ohne sicheren Treffer nennt die Status Bar die moegliche CMP und bietet die Auswahl an.
- `priority` entscheidet jetzt tatsaechlich, wenn mehrere Eintraege gleich gut passen.
- `--cmp` findet jeden Eintrag auch ueber seinen Anzeigenamen (bisher scheiterten 30, z.B. "Tarte au citron").
- CMP-Bibliothek: ungueltiger `detect`-Selektor bei Onepage Cookie Banner korrigiert.
- Skill-Dateien heissen `SKILL.md`, wie Claude Code es erwartet.

### 2026-12-24 -- Datenschutz und Sicherheit
- **Schwaerzung:** Reports, HAR-Dateien und Konsolenausgaben enthalten keine Zugangsdaten und keine erkannten Klartext-Nutzerdaten mehr, siehe [Datenschutz und Sicherheit](#datenschutz-und-sicherheit). Aeltere Reports und HARs koennen solche Daten noch enthalten.
- **HAR des Flow-Recorders:** Hat jetzt dasselbe Format wie bei Audit und Vergleich, ohne Antwort-Inhalte und Cookies, dafuer mit der Phase je Request. `flow-analyze.js` uebernimmt diese Phasen.
- **Maskierung:** Texte der Website koennen Tabellen und Codebloecke im Report nicht mehr zerlegen.
- **dataLayer:** Eintraege mit Zirkelbezuegen oder `null` brachen den Audit ab oder fehlten; DOM-Elemente und sehr grosse Eintraege werden gekuerzt. Die Tabelle zum E-Commerce-Pfad nennt auch Events aus `gtag('event', …)`.
- **Chromium-Sandbox** ist aktiv, wo das System sie zulaesst.
- `--project` kann nicht mehr aus `reports/` herausfuehren.

### 2026-12-24 -- Dialoge und Status Bar
- **Keine Haenger mehr:** Karten und Dialoge erscheinen nach dem Neuladen der Seite wieder (viele CMPs laden nach der Wahl neu). Wird das Fenster geschlossen, endet das Script mit einer Meldung statt endlos zu warten.
- **Strenge CSP:** Die Dialoge von `learn.js` reagierten auf Seiten ohne `unsafe-inline` nicht, alle Einblendungen verloren dort ihr Aussehen.
- **Nicht fernsteuerbar:** Bisher konnten Skripte der Seite und ihrer iframes die Dialoge beantworten.
- **Status Bar:** Verdeckt keine Banner am oberen Rand mehr, weder fuer den automatischen noch fuer den eigenen Klick, und bleibt nach dem Neuladen sichtbar.
- **Flow-Recorder:** Die Karte erscheint in allen Tabs und liegt ueber CMP-Bannern.
- `learn.js`: Ein eingegebener Selektor wird auch dann geprueft, wenn er nach "Pruefen" noch geaendert wurde.
- **Service Worker:** Der Hinweis "Keine Service Worker erkannt" beruecksichtigt jetzt auch spaeter und in iframes geladene.
- `compare.js` nutzt dieselbe Consent-Card wie der Audit, der Button heisst dort jetzt "Cookies akzeptiert".

### 2026-12-24 -- CMPs ohne Ablehnung
Bei 17 Eintraegen der CMP-Bibliothek stand fuer `accept` und `reject` derselbe Selektor: Der Reject-Durchlauf hat dort zugestimmt, der Report wies das Tracking danach als "trotz Reject" aus. **Audits mit diesen CMPs sollten wiederholt werden:** SecurePrivacy, Cookie Cracker, DNN Cookie Consent, Enzuzo, EU Cookie Directive Lite, EU Cookie Law, GDPR Cookie Consent, GDPR Tools, Oil.js, Simple Cookie Notification Bar, Simple GDPR Cookie Compliance, WF Cookie Consent, DSGVO Tools Cookie Hinweis, BE GDPR, MediaWiki CookieWarning, Magento 1 Cookie Restriction.

- CMPs mit `acceptOnly: true` ueberspringen Post-Reject, der Report nennt den Grund. Ohne eindeutigen Reject-Selektor fragt der Audit manuell; die Consent-Card hat dafuer neu **Keine Ablehnung möglich**, `learn.js` ebenso.
- KA Cookies: Der Reject-Selektor zeigte auf den Einstellungen-Button und ist entfernt (manueller Modus). Der Eintrag "None" (Shop-Hinweis von WooCommerce, keine CMP) ist geloescht.
- "Manuell übernehmen" in der Status Bar bleibt waehrend der Pre-Consent-Phase sichtbar.
- Das Projekt steht jetzt unter der [MIT-Lizenz](LICENSE).

### 2026-12-24 -- Gemeinsame Auswertung, falsche Treffer
- **CSP:** Requests, die die Content-Security-Policy blockiert, zaehlen nicht mehr als aktiver Tracker (bisher z.B. "Meta Pixel: Pre-Consent ja", obwohl nichts gesendet wurde). Report-Only-Verstoesse und blockierte Inline-Styles (auch die der eigenen Overlays) gelten nicht mehr als Blockade, gleiche Ressourcen stehen nur einmal in der Liste, die Zusammenfassung nennt die betroffenen Dienste. `compare.js` weist blockierte Tracker je Seite aus.
- **Tunnel ueberall:** Stape-getunnelte Hits fliessen in allen Tools in Tracker, Consent Mode, Container-IDs und **Requests je Dienst** ein (bisher fehlten dem Vergleich und dem Audit der Consent Mode, der Dienste-Tabelle getunnelte Google-Ads-Hits). Im Flow-Report behalten sie ihre Phase statt der Sammelphase "tunnel". `compare.js` und die `flow-*`-Tools erkennen jetzt auch TAGGRS.
- **Meta Pixel** meint nur noch das Pixel; `sdk.js` und Embeds laufen als eigenes Produkt "Facebook SDK / Social Plugins".
- **Zuordnung:** `gtag/destination` gehoert zum Dienst der ID statt zum GTM, Clarity-Hits werden auf allen Clustern als Event erkannt, URL-Patterns gelten nur fuer den Host, den sie nennen.
- **Custom Loader (Response-Analyse):** Nur noch Dateien mit echtem Container-Code, nicht mehr jedes Plugin-Skript, das den Tag Manager erwaehnt. Container ueber 500 KB werden mitgelesen, derselbe Loader zaehlt nur einmal.
- **Adblocker-Proben** von Loadern (`/g/collect?a=adblocker_check`) zaehlen nicht mehr als GA4-Hit.
- **Measurement-IDs und Collect-Endpunkte** umfassen jetzt auch direkte GA4-Hits an Google bzw. getunnelte Hits; `compare.js` meldete sonst "ABWEICHEND (A: keine)" bei gleicher ID.

### 2026-12-24 -- Phasen-Grenze am Klick, Ladefehler
- **Pre-/Post-Trennung:** `audit.js` und `compare.js` trennen die Requests jetzt am letzten Klick auf der Seite (auch in iframes), nicht mehr vor dem Klick bzw. erst bei der Bestaetigung in der Card. Bisher konnte ein einzelner Hit kurz vor dem Reject-Klick einen Tracker im Audit als "nach Reject aktiv" ausweisen; in `compare.js` landeten Hits direkt nach dem Consent unter Pre-Consent. Reports mit solchen Befunden sollten wiederholt werden.
- **Neue Tabs** zaehlen in allen Phasen mit, im HAR-Export steht jeder Request nur noch einmal.
- **Ladefehler:** Ist die Seite nicht erreichbar, brechen `audit.js`, `compare.js` und `flow-recorder.js` ab, statt einen leeren Report zu schreiben. HTTP-Fehlerstatus, nicht ausgefuehrte Shop-Schritte und ein gescheiterter Reject-Durchlauf stehen im Report.
- `compare.js`: Die Produkttabelle heisst jetzt "gesamt" statt "Post-Consent", sie umfasste immer schon beide Phasen.
- Gemeinsame Module: `lib/collector.js`, `lib/page-load.js`, `lib/har.js`, `lib/consent-mode.js`.

### 2026-12-24 -- Korrigierte Aussagen im Report
- **Nutzerdaten gehasht oder nicht:** Klartext neben einem Hash wird als `⚠ teils Klartext` ausgewiesen (bisher "gehasht"), der GA4-Token `em=tv.1~em.<hash>` als gehasht (bisher "nicht gehasht erkannt"). Nutzerdaten aus gespiegelten Google-Ads-Hits gehen nicht mehr verloren. Flow-Snapshots enthalten dafuer neu `plain`; gegen aeltere Snapshots vergleicht `flow-delta.js` den Hash-Status nicht, Baselines bei Bedarf mit `flow-analyze.js` neu erzeugen.
- **Consent Mode:** Ein Update zaehlt nur, wenn ein Purpose neu erteilt ist; `G111 -> G100` galt bisher als "Update korrekt". Steht gcs schon vor der Einwilligung auf erteilt, wird das eigens gemeldet.
- **Fehlende Shop-Events:** Es zaehlt der Event-Name im dataLayer (auch aus `gtag('event', …)`), nicht mehr, ob Produktdaten dabei waren.
- **`flow-recorder.js`** hat die Seite nie geoeffnet, sondern vor dem Laden auf das Ende der Aufnahme gewartet.

### 2026-12-20 -- Seznam SEM, Shoptet, Browser-Fenster
Seznam Event Measurement (`l.seznam.cz/sul.js`, `sem.seznam.cz/rtgconv`) wird als Tracking-Produkt erkannt, die native Shoptet Cookie-Bar steht in der CMP-Bibliothek (Beitrag von František Bujnovský). Die Browser-Fenster von Audit, Vergleich und CMP-Learn passen den Viewport an die Fenstergroesse an, die Status Bar laesst sich verschieben, im interaktiven E-Commerce-Pfad werden neue Tabs mitverfolgt (Beitraege von Andreas Kaiser). E-Commerce-Schritte erfassen ihre Requests jetzt ab Beginn des Schritts statt erst nach dem Laden der Seite: Bisher fehlten dort die Hits beim Seitenladen, etwa GA4 `view_item` oder Meta `ViewContent` auf der Produktseite.

### 2026-11-17 -- JENTIS
`pii-lib/` kennt JENTIS (Kopie aus der Extension). JENTIS laeuft auf einer zufaelligen Subdomain je Instanz und wird deshalb am Body erkannt, nicht an der URL: im Abschnitt **Requests je Dienst** mit den Events (gepushte Befehle wie `pageview` und `order`, eigene Events per `event_name`, eigene Events des Clients wie Scroll und Engagement) und dem Consent je Vendor als Consent-Signal (`Vendoren ✓9`, `✗5`, `ncm 7`). Nach dem Consent erneut gesendete Events zaehlen einmal. Produkte, die ein Container spaltenweise als `product_*`-Listen schickt, zaehlen als Artikel. Im Abgleich als Referenz-Request `jentis-dokumente`; fuer Auditor-Endpunkte, Validator und Stage-Regeln bewusst ohne Erkennung.

### 2026-11-09 -- Tests in GitHub Actions, Playwright global
- Neu `npm test` (Klassifizierung, Report-Baselines) und `npm run test:browser` (echter Audit-Lauf gegen die CSP-Testseite), beide bei jedem Push in GitHub Actions -- siehe [Tests](#tests).
- Die CSP-Testseite nutzt die Selektoren von Fakecentrics und wird ohne `--cmp` erkannt.
- Playwright wird global installiert und ueber `NODE_PATH` geladen; das Repo hat keine lokalen Abhaengigkeiten mehr.

### 2026-11-08 -- Requests je Dienst, Google Tag Gateway, Abgleich mit Extension und Stage

`audit.js` und `compare.js` werten Requests jetzt mit denselben Parsern aus wie der Flow-Vergleich und die Browser-Extension (`pii-lib/`, gemeinsamer Kern `lib/service-records.js`). Neuer Report-Abschnitt **Requests je Dienst**; die bisherige Eigenlogik fuer Enhanced Conversions (nur GA4, nur `ect`/`em`) und Dynamic Remarketing (nur `ecomm_*`/`dynx_*`, das gtag-Format `data=` fiel durch) entfaellt.

- Google Ads auf der eigenen Domain wird erkannt (Google Tag Gateway, sGTM) -- bisher wurden diese Hits als Same-Domain-Requests verworfen und fehlten im Audit komplett.
- Vendor-Library: Google Ads auf `www.google.<tld>` (`ccm/collect`, `1p-user-list`, `rmkt/collect`, `1p-conversion`, `form-data`) lief als "Sonstige Third-Party"; Reddit `/rp` (neben `/rp.gif`) nur ueber die Domain; LinkedIn `/wa` jetzt Typ `event`; `www.google.<tld>/ads/ga-audiences` (Google Signals, `tid=G-…`) gehoert zu GA4 (Typ `remarketing`) statt "Sonstige Third-Party".
- Parser (aus der Extension): multipart-Bodies (grosse Meta-Events), Reddit `POST /rp`, LinkedIn `/wa` ohne gzip (`fmt=b`) und im Flow-Vergleich ausgewertet, GA4- und Meta-Werte samt Transaktions-ID, Google-Tag-Gateway-Kurzform `as/p/c`, Meta-Nutzerdaten in der verschachtelten Form `aud[em][0][v]`.
- Neue Option `--cookie name=value` fuer Testseiten, die nur mit einem Freischalt-Cookie tracken.
- SST-Abschnitt: Hinweis auf den Stape Data Client (Format, kein Dienst).
- Vendor-Library: `ccm/s/collect` (Server-Ping auf `ad.doubleclick.net`) gehoert zu Google Ads statt zu Floodlight.
- Neu `abgleich/` (`npm run abgleich`): schickt Referenz-Requests je Dienst und Formatvariante durch Auditor, Parser, EC Data Validator und Stage in a Box und meldet Abweichungen vom erwarteten Stand, dazu ob `pii-lib/` noch der Extension entspricht. Beschreibung in [abgleich/README.md](abgleich/README.md).
- CMP-Bibliothek: Fakecentrics (Test-CMP), damit Audits auf Testseiten mit dieser CMP nicht im manuellen Modus laufen.

### 2026-09-06 -- Parser-Gleichstand mit der Browser-Extension

Die vendored Parser unter `pii-lib/` decken jetzt dieselben 16 Dienste ab wie das DevTools-Panel der Extension. Neu mit PII-/Event-Auswertung im Flow-Vergleich: Floodlight, LinkedIn, Reddit, Snapchat, HubSpot, Criteo, Taboola, Outbrain, Awin. Die sechs vorhandenen Parser waren gedriftet und sind mitgezogen worden.

Dabei fiel eine Fehlklassifikation auf: Die alte First-Party-Erkennung schloss allein aus der URL-Form (`v=2` plus `tid=G-`) auf einen First-Party-Transport und wies deshalb Google-eigene Hosts wie `stats.g.doubleclick.net` oder `pagead2.googlesyndication.com` als eigenes Setup aus. Jetzt entscheidet ein eTLD+1-Vergleich gegen die Seiten-URL.

### 2026-09-06 -- OpenAI Ads Pixel

Das OpenAI-Pixel (`oaiq`) wird erkannt und ausgewertet -- als Praesenz in den Tracker-Tabellen und in einem eigenen Report-Abschnitt. Auswertbar ist mehr als bei anderen Pixeln, weil das SDK ein eigenes Diagnostic-Event mitschickt: es meldet den Consent-Zustand, die Konto-Einstellung fuer Automatic Advanced Matching und die Events, die es selbst **verworfen** hat (samt Grund) -- also Implementierungsfehler, die sonst unsichtbar bleiben, weil zu ihnen gar kein Request existiert.

Zwei Eigenheiten praegen den Abschnitt: Das Pixel ist **Opt-out** (es misst ohne expliziten Widerspruch und kennt weder TCF noch Consent Mode), deshalb traegt jedes Event seine Consent-Phase. Und der `user`-Block ist nach **Herkunft** verschachtelt, weshalb der Report unterscheiden kann, ob die Website einen Identifier uebergeben hat oder das SDK ihn selbst von der Seite gelesen hat.

### 2026-07-16 -- Grosser CMP-Bibliothek-Ausbau: 77 -> 122

Die CMP-Bibliothek wuchs an einem Tag von **77 auf 122** Consent-Banner und CMPs (+45). Ablauf: automatischer Sieblauf ueber eine grosse CMP-Liste, anschliessend ein headful DOM-Harvester mit Klick-Verifikation (nur tatsaechlich klick-verifizierte Selektoren wurden uebernommen). Haertefaelle -- Shadow DOM, iframe-basierte Banner, Two-Step-Reject (Second Layer) und bot-erkannte Seiten -- wurden per Hand nachgezogen. Nebenbei mehrere Fehllabels bereinigt (als eigenstaendige CMPs exportierte Engine-Klone von CCM19, Complianz, Avia, Ezoic, Truendo u.a.).

### davor

- **2026-05** -- 43 verifizierte CMPs (Basis)
- Start -- ~40 CMPs (initiale Library)

## Danke

♥️ Danke an [Consent-O-Matic](https://github.com/cavi-au/Consent-O-Matic) (CAVI, Aarhus University, MIT-Lizenz): Die Browser-Erweiterung beantwortet Consent-Banner automatisch nach den eigenen Vorgaben. Ihre Regeln fuer Banner in iframes waren der Anstoss fuer die iframe-Unterstuetzung des Auditors.

♥️ Danke: Die Quelle für den Ausbau der CMP Bibliothek des Auditors von 77 auf 122 CMPs und Banner war eine von Joachim Nickel bereitgestellte CMP-Liste aus [exatics](https://www.exatics.de/).

## Lizenz

[MIT](LICENSE)
