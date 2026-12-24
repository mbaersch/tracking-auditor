# Tracking-Vergleich: Standard GTM vs. sGTM Custom Loader

| | Details |
|---|---|
| Datum | 2026-12-24 15:30:42 |
| URL A (Standard GTM) | https://wolf359.locutus.borg/ |
| URL B (sGTM Custom Loader) | https://unimatrix-zero.locutus.borg/ |
| Requests A | 12 (2 pre / 10 post) |
| Requests B | 6 (1 pre / 5 post) |

## TL;DR

- **3** Tracking-Produkte auf beiden Seiten
- **4** nur auf Standard GTM: LinkedIn Insight Tag, Google Ads, TikTok Pixel, OpenAI Ads Pixel
- Container-IDs: identisch (A: keine | B: keine)
- Measurement-IDs: identisch (A: G-1701DNCC | B: G-1701DNCC)
- Custom Loader: A=nein | B=picard.locutus.borg
- Consent Mode: identisch (Advanced)

## Tracking-Vergleich (gesamt)

| Produkt | Kategorie | Standard GTM | sGTM Custom Loader | Status |
|---------|-----------|--------|--------|--------|
| Google Analytics 4 | analytics | pageview, event | generate_lead, pageview (sst-tunnel) | ABWEICHEND |
| Meta Pixel | advertising | pageview, event | event | ABWEICHEND |
| Microsoft Ads (UET) | advertising | event | event | identisch |
| LinkedIn Insight Tag | advertising | vorhanden | - | nur Standard GTM |
| Google Ads | advertising | vorhanden | - | nur Standard GTM |
| TikTok Pixel | advertising | vorhanden | - | nur Standard GTM |
| OpenAI Ads Pixel | advertising | vorhanden | - | nur Standard GTM |

## Pre-Consent Requests

| Produkt | Standard GTM | sGTM Custom Loader |
|---------|--------|--------|
| Google Analytics 4 | pageview | pageview |
| LinkedIn Insight Tag | event | - |

## Consent Mode

| | Standard GTM | sGTM Custom Loader |
|---|---|---|
| Typ | Advanced | Advanced |
| Pre-Consent gcs | `G100` | `G100` |
| Post-Consent gcs | `G111` | `G111` |
| Pre-Consent gcd | `13p3p3p2p5l1` | `13p3p3p2p5l1` |
| Post-Consent gcd | `13t3t3t2t5l1` | `13t3t3t2t5l1` |

## Requests je Dienst

Ausgewertet mit den Parsern der pii-lib: Events, Werte und Nutzerdaten je Phase (Felder vorhanden, nicht ihre Werte).

### Standard GTM

| Dienst | Phase | Events | Wert | Transaktion | Artikel | Nutzerdaten | Consent-Signal |
|--------|-------|--------|------|-------------|---------|-------------|----------------|
| Google Analytics 4 | pre-consent | page_view | – | – | – | – | gcs=G100 |
| Google Analytics 4 | post-consent | page_view ×2, purchase | 1× (EUR) | 1 | – | – | gcs=G111 |
| LinkedIn Insight Tag | pre-consent | PageView | – | – | – | – | – |
| Google Ads | post-consent | conversion, upd | 1× (EUR) | 1 | – | E-Mail (gehasht) | gcs=G111 |
| Meta Pixel | post-consent | PageView, Lead | – | – | – | E-Mail (gehasht) | – |
| Microsoft UET (Bing Ads) | post-consent | pageLoad | – | – | – | – | asc=– |
| TikTok Pixel | post-consent | Pageview | – | – | – | – | – |
| OpenAI Pixel | post-consent | page_view | – | – | – | – | denied |

### sGTM Custom Loader

| Dienst | Phase | Events | Wert | Transaktion | Artikel | Nutzerdaten | Consent-Signal |
|--------|-------|--------|------|-------------|---------|-------------|----------------|
| Google Analytics 4 | pre-consent | page_view | – | – | – | – | gcs=G100 |
| Google Analytics 4 | post-consent | page_view, generate_lead | – | – | – | E-Mail (gehasht) | gcs=G111 |
| Meta Pixel | post-consent | Lead | – | – | – | E-Mail (gehasht) | – |
| Microsoft UET (Bing Ads) | post-consent | pageLoad | – | – | – | – | asc=– |

## SST / Custom Loader Details

### Standard GTM
Keine Loader erkannt.

### sGTM Custom Loader
- **Stape Custom Loader**: `picard.locutus.borg`
- Collect-Endpoints:
  - `picard.locutus.borg/g/collect` (G-1701DNCC)

## HAR-Dateien

- Standard GTM: `compare-wolf359_locutus_borg-2026-12-24-153042-a.har`
- sGTM Custom Loader: `compare-wolf359_locutus_borg-2026-12-24-153042-b.har`
