---
name: cmp-learn
description: Use when user wants to learn, add, or teach a new CMP (Consent Management Platform) to the library. Triggers on keywords like CMP einlernen, learn CMP, CMP hinzufuegen, neue CMP, Consent-Banner lernen, CMP-Selektoren. NOT for running audits -- use tagging-audit skill for that.
---

# CMP einlernen

Interaktives Einlernen von Accept-, Reject- und Detect-Selektoren fuer eine Consent Management Platform (CMP). Die gelernten Selektoren werden in `cmp-library.json` gespeichert und stehen dann fuer alle zukuenftigen Audits zur Verfuegung.

## Arbeitsverzeichnis

Alle Befehle laufen im **Repository-Root** (dort wo `learn.js` liegt).

## Wann diesen Skill nutzen

- User will gezielt eine CMP einlernen (ohne Audit)
- User sagt "lerne diese CMP", "fuege CMP hinzu", "CMP-Selektoren einsammeln"
- NICHT wenn ein Audit gewuenscht ist -- dafuer den **tagging-audit** Skill nutzen
- Audits lernen keine CMPs mehr -- der manuelle Modus zeigt nur eine Consent Card. Diesen Skill nutzen um CMPs VOR dem Audit einzulernen.

## Workflow

### 1. Parameter erfragen

**Pflicht:**
- **URL** -- eine Seite, auf der das CMP-Banner erscheint

**Optional:**
- **CMP-Name** -- kann via `--cmp` angegeben werden; wird sonst am Ende im Browser oder Terminal abgefragt
- **Two-Step Reject** -- wird bei Shadow DOM CMPs interaktiv erfragt ("Ist der Ablehnen-Button direkt sichtbar?"). `--two-step-reject` nur als CLI-Override noetig.

### 2. Learn starten

```bash
# Standard: nur URL, alles andere wird interaktiv erfragt
node learn.js --url https://example.com

# Mit vorgegebenem CMP-Namen
node learn.js --url https://example.com --cmp "MyCMP"

# CLI-Override fuer Two-Step (selten noetig, wird normalerweise interaktiv erkannt)
node learn.js --url https://example.com --two-step-reject
```

**Was passiert:** Ein sichtbarer Browser oeffnet sich und fuehrt interaktiv durch den Prozess:

1. **Accept lernen:** Schwebende Card am unteren Rand -> User klickt Accept-Button -> eindeutiger Selektor wird ermittelt, zur Bestaetigung angezeigt und auf der neu geladenen Seite geprueft. Trifft er dort nicht (z.B. wechselnde ID), wird ein stabiler Selektor abgefragt
2. **iframe:** Liegt der Banner in einem iframe, klickt der User ihn genauso an; die Bestaetigung zeigt "Liegt in einem iframe". Wichtig ist dann ein Detect-Selektor: Ohne ihn erkennt der Audit Banner in iframes nicht automatisch.
   **Shadow DOM:** Falls der Klick auf ein nicht-interaktives Element trifft, erscheint eine schwebende Hint-Card (kein Overlay). Die Seite bleibt fuer DevTools zugaenglich. User sucht den Selektor, klickt "Bereit", gibt ihn ein und er wird live validiert.
3. **Reject lernen:** Frischer Browser-Kontext. Bei Shadow DOM wird gefragt ob der Reject-Button direkt sichtbar ist oder ein Zwischenschritt noetig ist (Two-Step). Bietet der Banner keine Ablehnung an, waehlt der User **Keine Ablehnung möglich** (`acceptOnly: true`, Audits lassen Post-Reject dann aus). Beim normalen Flow wird der Klick erfasst wie bei Accept.
4. **Library-Matching:** Die Eintraege der Library werden am Banner der Seite geprueft. Bei Match: User kann den existierenden Eintrag wiederverwenden (fertig) oder ein neues CMP anlegen.
5. **Detect-Selektoren:** Automatischer Vorschlag von Container-IDs (z.B. `#usercentrics-root`, `#CybotCookiebotDialog`) aus der DOM-Umgebung. User kann bestaetigen, anpassen oder ueberspringen. Ein Detect-Selektor macht die Auto-Erkennung im Audit sicher: Ist einer hinterlegt, klickt der Audit nur, wenn er trifft.
6. **CMP-Name + Priority:** Falls nicht via `--cmp` angegeben, wird Name und Priority in einem kombinierten Dialog abgefragt (Browser-Overlay oder Terminal). Priority reicht von 1 (sehr haeufig) bis 9 (sehr selten), Default ist 3 (normal). Sie entscheidet im Audit, wenn mehrere Eintraege gleich gut passen.
7. **Speichern:** Alle Selektoren (accept, reject, rejectSteps, detect) werden in `cmp-library.json` gespeichert.

### 3. Ergebnis bestaetigen

Nach Abschluss: `cmp-library.json` lesen und die neuen Selektoren anzeigen. Bestaetigen, dass die CMP jetzt fuer Audits verfuegbar ist.

## Alle Parameter (Referenz)

| Parameter | Beschreibung |
|-----------|-------------|
| `--url` | Seite mit CMP-Banner (Pflicht) |
| `--cmp` | Name fuer die Library (optional, wird sonst interaktiv abgefragt) |
| `--two-step-reject` | CLI-Override: Zweistufigen Reject erzwingen (wird bei Shadow DOM automatisch erfragt) |
| `--library` | Andere Bibliotheksdatei statt `cmp-library.json`, z.B. zum Ausprobieren |
| `--terminal` | Terminal-Modus statt Browser-UI (Legacy, nicht empfohlen) |
