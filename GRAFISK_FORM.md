# Grafisk form — Nordisk Arkitektstudio

Detta dokument specificerar det visuella designsystemet **«Nordisk Arkitektstudio»** (Alternativ 2) i **Plankan**, exakt såsom det är implementerat i `index.html`, `src/main.ts`, `src/ui/styles.css` och stilmodulerna under `src/ui/styles/`.

Samtliga CSS-moduler laddas i strikt kaskadordning via `src/ui/styles.css`:
`tokens.css` → `layout.css` → `components.css` → `steps.css` → `legend.css` → `rita.css` → `rita-panel.css` → `granska.css` → `blad.css` → `blad-fysisk.css` → `leverera.css` → `modals.css` → `responsive.css`.

---

## 1. Designprinciper och rumslig uppdelning

Designsystemet bygger på kontrast mellan en ljus, obruten ritningsyta och lätta, svävande pärlglaskapslar med hårlinjekanter:

1. **Kant-till-kant-arbetsyta (Studio / Paper Workspace):**
   - Arbetsytan (`.pv-shell`, `.pv-workspace`, `.pv-stage`) fyller `100vw × 100vh` utan tunga sidoramar.
   - I rit- och kartstegen (`data-step="1"`–`"6"`) nollställs `.pv-stage`-utfyllnad (`padding: 0; overflow: hidden`) så att kart- och CAD-vyer löper kant-till-kant under svävande reglage.
2. **Svävande pärlglaskapslar (Pearl-Glass Floating Capsules):**
   - Toppnavigering (`.pv-header`), vänster verktygslist (`.pv-tool-rail`), höger inspektionspanel (`.pv-panel`) och nedre statuslist (`.pv-statusbar`) svävar `12–16 px` indragna från skärmkanterna över arbetsytan med frostad genomskinlighet (`--glass-bg` / `--glass-bg-strong` + `--glass-blur`).
   - `.pv-header`, `.pv-statusbar` och `.pv-panel` har `pointer-events: none` på ytterbehållaren och `pointer-events: auto` på sina barnkort/kapslar, så att kartan kan panoreras och klickas även i mellanrummen.
3. **Kartografisk papperskontrast (Canvas Ground vs Sheet Paper):**
   - **Ritningsgrund (Map Canvas Ground):** `#F8F9FA` (`--bg-paper`) ger en varmt neutral, papperslik bakgrund i Startvy, Underlag, Rita och Granska.
   - **Bladbakgrund (Sheet Backdrop):** I Steg 5 Blad (`.pv-shell.is-step-blad`) mörknar studiobakgrunden till `#EEF0F2` (`--bg-sheet-backdrop`) så att vita tryckark (`.pv-sheet-canvas` med `#ffffff` och `--sheet-shadow`) och 3D-vyer (`.pv-3d-viewport`) avtecknar sig tydligt som fysiska pappersblad på ett ritbord.
4. **Tillgänglighet & offline-suveränitet:**
   - Alla text- och statuskombinationer uppfyller **WCAG AA (≥ 4,5:1)**.
   - Alla typsnitt är 100 % lokalt inbäddade (inga externa CDN-anrop) och kombineras med skarpa `1px`-hårlinjekanter (`rgba(20, 24, 26, 0.09)`).

---

## 2. Färgpalett och CSS Custom Properties

Alla grundvariabler definieras på `:root` i `src/ui/styles/tokens.css`. Notera att designsystemet uttrycker ytor via `--bg-*` och `--glass-*` samt text och linjefärg via `--text-*` och `--accent-slate` (inga separata `--surface-*`- eller `--ink-*`-tokennamn används).

### 2.1 Bakgrunder och ytor (`--bg-*`)

| Token | Värde | Användning |
|---|---|---|
| `--bg-paper` | `#F8F9FA` | Primär kant-till-kant-ritningsyta, `body`, `.pv-shell`, `.pv-start`, `.pv-map-viewport`, `.pv-cad-viewport`, `.pv-granska-bg` |
| `--bg-sheet-backdrop` | `#EEF0F2` | Dämpat ritbordsunderlag i Steg 5 Blad (`.pv-shell.is-step-blad`) bakom vita pappersark |
| `--bg-surface-solid` | `#FFFFFF` | Opaka kontroller, inmatningsfält, listrader, KPI-kort, sekundära knappar, 3D-viewport |
| `--bg-muted` | `#F1F3F5` | Subtila fältbakgrunder, alternerande tabellrader, rubrikrader i paneler/popovers, tangentbordsbrickor (`.pv-kbd`), kodbrickor |

### 2.2 Pärlglas och hårlinjekanter (`--glass-*`, `--border-subtle`)

| Token | Värde | Användning |
|---|---|---|
| `--glass-bg` | `rgba(255, 255, 255, 0.86)` | Standard pärlglas för `.pv-capsule`, `.pv-glass-card`, `.pv-card`, `.pv-tool-rail`, `.pv-map-toolbar`, statusnoter |
| `--glass-bg-strong` | `rgba(255, 255, 255, 0.94)` | Tätare pärlglas för överlägg och panelkort: `.pv-start-card`, `.pv-tara-bar`, `.pv-panel > .pv-card`, `.pv-autosave-popover`, `.pv-osnap-popover`, `.pv-cad-bottom-stack`, `.pv-blad-tabs`, `.pv-pb-panel`, `.pv-modal`, `.pv-wheel-actions` |
| `--glass-border` | `1px solid rgba(20, 24, 26, 0.09)` | Hårlinjeram runt svävande kapslar och glaskort |
| `--border-subtle` | `1px solid rgba(20, 24, 26, 0.09)` | Hårlinjeram för knappar, fält, tabellrader och avdelare |

### 2.3 Textfärger (`--text-*`)

| Token | Värde | Användning |
|---|---|---|
| `--text-primary` | `#181A1C` | Primär brödtext, rubriker, aktiva tabb-/menytexter och koordinatvärden |
| `--text-secondary` | `#525C65` | Sekundär text, fältetiketter, versala grupp-/panelrubriker, dämpade ledtexter (`.pv-muted`, `.pv-hint`) |
| `--text-inverse` | `#FFFFFF` | Ljus text på djup skiffer (`--accent-slate`), t.ex. i primärknappar, aktivt arbetssteg, verktygstips och Tara-klocka |

### 2.4 Accenter (`--accent-*`)

| Token | Värde | Användning |
|---|---|---|
| `--accent-slate` | `#1F2933` | Djup skiffer för primära CTA-knappar (`.pv-btn-primary`), aktivt arbetssteg (`.pv-step-btn.is-active`), understrykning av aktiv panelflik, mörk bakgrund på `.pv-tooltip` och `.pv-tara-clock` |
| `--accent-slate-hover` | `#111827` | Hover-tillstånd på primärknappar (`.pv-btn-primary:hover`) och `.pv-tara-jump-btn:hover` |
| `--accent-sage-bg` | `#DCE6DF` | Dämpad salvia för aktiva/valda tillstånd (`.pv-btn.is-active`, `.pv-btn.is-toggled`, `.pv-rail-tool.is-active`, `.pv-blad-tab.is-active`, `.pv-filter-chip.is-active`, valda katalog-/byggnadsrader) |
| `--accent-sage-fg` | `#2E6B55` | Text-, ikon- och `accent-color`-färg för salvia-aktiva reglage, länkar (`.pv-link-text`) och OSNAP-glyfer |
| `--accent-sage-border` | `#6B8E78` | Fokusring (`:focus-visible`), aktiva ramar på knappar/kort och vänstermarkering på planbeskrivningsavsnitt |

### 2.5 Semantisk status (`--status-*`, WCAG AA-verifierad)

| Kategori | Bakgrund (`-bg`) | Förgrund (`-fg`) | Kant (`-border`) | Användning |
|---|---|---|---|---|
| **Godkänd / OK** | `--status-ok-bg: #DCE6DF` | `--status-ok-fg: #21533F` | `--status-ok-border: #6B8E78` | `.pv-banner-ok`, `.pv-pill-ok`, `.pv-readiness-badge.is-ok`, `.pv-header-readiness-pill.is-ok`, `.pv-traffic-light.is-green`, `.pv-pb-badge.is-ready`, direktfilsspar-indikator |
| **Varning** | `--status-warn-bg: #FFFBEB` | `--status-warn-fg: #92400E` | `--status-warn-border: #F59E0B` | `.pv-btn-warn`, `.pv-draft-banner`, `.pv-non-binding-stamp`, `.pv-traffic-light.is-amber`, `.pv-sev-badge.is-warning`, `.pv-pm-warning-banner`, `.pv-pm-assumed-badge` |
| **Fel / Blockerad** | `--status-err-bg: #FEF2F2` | `--status-err-fg: #991B1B` | `--status-err-border: #EF4444` | `.pv-banner-err`, `.pv-pill-err`, `.pv-readiness-badge.is-err`, `.pv-traffic-light.is-red`, `.pv-sev-badge.is-error`, `.pv-pb-badge.is-incomplete`, `.pv-zip-disabled-reason` |

### 2.6 Kompletterande hårdvaru-/kontextfärger i stilmallarna

Utöver `:root`-tokens används följande fasta färger för särskilda kontrast- och kartbehov:
- **Inaktiverade knappar & verktygsikoner (`:disabled`):** bakgrund `#E5E7EB`, text `#525C65`, kant `rgba(20, 24, 26, 0.10)`, `opacity: 1` (garanterad läsbarhet i inaktivt läge).
- **Hover på spökliknande/transparenta knappar:** `rgba(31, 41, 51, 0.06)` (`.pv-step-btn:hover`, `.pv-btn-ghost:hover`, `.pv-blad-tab:hover`); hover-kant på standardknapp `rgba(20, 24, 26, 0.18)`.
- **Pappersyta på ark (`.pv-sheet-canvas`, `.pv-sektion-keymap-wrap`):** rent vitt `#ffffff`.
- **Modalbakgrund (`.pv-modal-backdrop`):** `rgba(15, 23, 42, 0.28)` med `backdrop-filter: blur(4px)`.
- **Lagerpalettens miniatyrsymboler (`.pv-plan-swatch` i `rita-panel.css`):** planområde `#ffffff` + `2px solid #000000`; användning `#fde68a` + `1.5px dashed #1e293b`; egenskap `45deg`-skraffering (`#ffffff`/`#cbd5e1`) + `1.2px dashed #0f172a`; linje/gräns `#0f172a`; punkt `#9fd18b` + `1.5px solid #0f172a`.
- **Favicon & varumärkesikon (`index.html`, `shellChrome.ts`):** skiffer `#1F2933`, salviapapper `#DCE6DF`, salviastreck `#2E6B55`, papper `#F8F9FA` / `#FFFFFF`.

---

## 3. Typografi och typsnittsladdning

Alla fyra typsnittsfamiljer (**Newsreader**, **Public Sans**, **IBM Plex Mono** och **Arimo**) är lokalt inbäddade i `src/assets/fonts/` (licens: SIL OFL / Apache 2.0).

### 3.1 CSS-tokens och `@font-face` (`src/ui/styles/tokens.css`)

| Token | Stack | Lokala WOFF2-filer (`src/assets/fonts/ui/`) |
|---|---|---|
| `--font-serif` | `'Newsreader', Georgia, 'Times New Roman', serif` | `newsreader-latin-600-normal.woff2` (`font-weight: 600`, `font-display: swap`) |
| `--font-sans` | `'Public Sans', 'Arimo', system-ui, -apple-system, 'Segoe UI', sans-serif` | `public-sans-latin-400-normal.woff2` (`400`), `public-sans-latin-600-normal.woff2` (`600`), `public-sans-latin-700-normal.woff2` (`700`) |
| `--font-mono` | `'IBM Plex Mono', ui-monospace, Consolas, monospace` | `ibm-plex-mono-latin-400-normal.woff2` (`400`, `font-display: swap`) |

### 3.2 Kartografiskt och PDF-typsnitt (`Arimo`)

För kartografisk canvas-rendering, SVG-teckenförklaring och PDF-export används komprimerade TrueType-typsnitt i `src/assets/fonts/`:
- `Arimo-Regular.ttf.gz` (vikt `400`, `normal`)
- `Arimo-Bold.ttf.gz` (vikt `700`, `normal`)
- `Arimo-Italic.ttf.gz` (vikt `400`, `italic`)

Dessa packas upp via `fflate` (`gunzipSync` i `src/sheet/textLayout.ts`), registreras i webbläsarens `document.fonts` via `new FontFace('Arimo', ...)` i `src/main.ts` (`registerArimoFonts()`), samt bäddas in i genererade PDF-dokument via `embedArimoFontSet(...)` (med `@pdf-lib/fontkit`).

### 3.3 Typsnittshierarki, storlekar, vikter och radhöjder

| Roll / Klass | Familj | Storlek | Vikt | Radhöjd / Egenskaper |
|---|---|---|---|---|
| **Bas (html/body)** | `--font-sans` | `14px` | `400` | `line-height: 1.45`, `-webkit-font-smoothing: antialiased` |
| **Startvy-titel** (`.pv-start-titel`) | `--font-serif` | `28px` | `600` | `line-height: 1.1`, centrerad |
| **Granska/Leverera-rubrik** (`.pv-granska-header .pv-card-title`, `.pv-modal-title`) | `--font-serif` | `20px` | `600` | `line-height: 1.2` (modal titel standard radhöjd) |
| **Katalogrubrik** (`.pv-legend-heading`) | `--font-serif` | `18px` | `600` | — |
| **Kortrubrik** (`.pv-card-title`) | `--font-serif` | `17px` | `600` | `letter-spacing: 0` |
| **Varumärkestitel** (`.pv-brand-title`) & trafikljus (`.pv-traffic-title`) | `--font-serif` | `16px` | `600` | `line-height: 1` (varumärke) |
| **Formkontroller** (`button`, `input`, `select`, `textarea`) | `--font-sans` | `13px` | `400`/`600` | Knappar har `font-weight: 600` |
| **Kompakta knappar / korttext** (`.pv-btn-sm`, `.pv-hint`, `.pv-banner`) | `--font-sans` | `12px–13px` | `400`/`600` | `line-height: 1.4`–`1.45` |
| **Versala sektion-/panelrubriker** (`.pv-panel .pv-card-title`, `.pv-panel-subheading`, `.pv-kpi-label`, `.pv-osnap-title`, `.pv-legend-section-heading`) | `--font-sans` | `10.5px–11.5px` | `700` | `text-transform: uppercase`, `letter-spacing: 0.04em`–`0.05em` |
| **Verktygslistens gruppetiketter** (`.pv-rail-group-heading`) | `--font-sans` | `9px` | `700` | `line-height: 1.15`, `text-transform: uppercase`, `letter-spacing: 0.04em` |
| **Tabell-/KPI-värden** (`.pv-kpi-value`, `.pv-tara-score-value`) | `--font-mono` | `17px` / `26px` | `400` | `font-variant-numeric: tabular-nums` |
| **Koordinater, skalor, koder & tangentbord** (`.pv-status-item`, `.pv-tara-clock`, `.pv-kv-val`, `.pv-num-input`, `.pv-legend-code`, `.pv-kbd`) | `--font-mono` | `10.5px–15px` | `400` (`600` i `is-active`/koder) | `font-variant-numeric: tabular-nums` för numerik och klocka |
| **Snabbknappsbricka på verktyg** (`.pv-rail-kbd`) | `--font-mono` | `7.5px` | `700` | `line-height: 1`, `opacity: 0.65` |

---

## 4. Hörnradier (`--radius-*` och lokala radier)

| Token / Värde | Mått | Element |
|---|---|---|
| `--radius-pill` | `9999px` | `.pv-capsule`, `.pv-step-btn`, `.pv-header-actions .pv-btn`, `.pv-header-readiness-pill`, `.pv-blad-tabs`, `.pv-blad-tab`, `.pv-mode-tabs`, `.pv-mode-tab`, `.pv-filter-chip`, `.pv-legend-filter-tab`, `.pv-template-chip`, `.pv-zoom-pill`, `.pv-cad-status-bar`, `.pv-pill`, `.pv-readiness-badge`, `.pv-sev-badge`, `.pv-pb-badge`, `.pv-wheel-slot`, `.pv-layer-count` |
| `--radius-card` | `12px` | `.pv-glass-card`, `.pv-card`, `.pv-start-card`, `.pv-tool-rail`, `.pv-panel > .pv-card`, `.pv-tara-bar`, `.pv-draft-banner`, `.pv-detail-drawer`, `.pv-autosave-popover`, `.pv-osnap-popover`, `.pv-cad-bottom-stack > *`, `.pv-map-toolbar`, `.pv-pb-panel`, `.pv-modal`, `.pv-wheel-actions` |
| `--radius-control` | `8px` | `.pv-btn`, `.pv-input`, `.pv-select`, `.pv-num-input`, `.pv-banner`, `.pv-kv-grid`, `.pv-issue-item`, `.pv-kpi-card`, `.pv-catalog-item`, `.pv-rita-legend-item`, `.pv-layer-row`, `.pv-template-card`, `.pv-tooltip`, `.pv-tara-clock` |
| `6px` | fast | `.pv-rail-tool`, `.pv-rail-badge`, `.pv-wheel-actions button`, `.pv-stacked-item`, `.pv-sol-building-row`, `.pv-sektion-item`, `.pv-ill-compass-btn`, `.pv-ill-swatch-btn`, `.pv-sheet-check-row` |
| `5px` / `4px` / `3px` | fast | `.pv-kbd` (`5px`); ritningsark `.pv-sheet-canvas`, 3D-viewport `.pv-3d-viewport`, kodbrickor `.pv-legend-code`, `.pv-tooltip-kbd` (`4px`); små färgprover `.pv-template-swatch`, `.pv-ill-swatch-chip`, `.pv-plan-swatch` (`3px`) |
| `0px` (`border-radius: 0`) | fast | Undantag för skarpa tekniska kontroller i delvyn **Fysisk modell** (`blad-fysisk.css`): `.pv-pm-3d-viewport`, `.pv-pm-mini-field .pv-input/.pv-select`, `.pv-pm-warning-actions .pv-btn`, `.pv-pm-bulk-actions .pv-btn`, `.pv-pm-export-grid .pv-btn`, `.pv-pm-zip-btn` |

---

## 5. Skuggor, elevation och oskärpeeffekter

### 5.1 Skuggtokens och `backdrop-filter`

- **Pärlglas-skugga (`--glass-shadow`):**
  `0 6px 24px rgba(18, 24, 30, 0.06), 0 1px 3px rgba(18, 24, 30, 0.04)`
  Används på svävande kapslar, kort, verktygslisten, verktygsraden, underlagsfickan och flytande CAD-lister.
- **Ark- och modal-skugga (`--sheet-shadow`):**
  `0 12px 36px rgba(18, 24, 30, 0.10), 0 2px 6px rgba(18, 24, 30, 0.06)`
  Används på tunga pappersytor och överlagrade element: `.pv-start-card`, `.pv-sheet-canvas`, `.pv-3d-viewport`, `.pv-modal`, `.pv-autosave-popover`, `.pv-osnap-popover`, `.pv-wheel-actions`, `.pv-tooltip`.
- **Frostat glas (`--glass-blur`):**
  `blur(18px) saturate(135%)` (med `-webkit-backdrop-filter` för WebKit/Safari).
- **Modalbakgrund (`.pv-modal-backdrop`):**
  `background: rgba(15, 23, 42, 0.28); backdrop-filter: blur(4px);`
- **Verktygshjul (`.pv-wheel-ring`):**
  `filter: drop-shadow(0 6px 18px rgba(18, 24, 30, 0.14));`

### 5.2 Z-index-hierarki (lagerordning)

| `z-index` | Element | Roll |
|---|---|---|
| `1` | `.pv-granska-bg` | Kartbakgrund i Steg 4 Granska |
| `10` | `.pv-dual-grid` | Dubbla glaskort i Steg 2 & 6 |
| `20` | `.pv-granska-card`, `.pv-granska-summary`, `.pv-ill-inline-text-box` | Flytande granskningskort / inline-textruta |
| `26` | `.pv-detail-drawer` / `.pv-underlag-drawer` | Nedre vänstra lager- och attributlådan i Steg 1 |
| `28` | `.pv-zoom-pill`, `.pv-cad-bottom-stack` | Flytande zoomkapsel (Steg 1) och nedre CAD-stapel (Steg 3) |
| `29` | `.pv-cad-card > .pv-map-toolbar` | Övre ritningsverktygslist i Steg 3 |
| `30` | `.pv-tool-rail`, `.pv-panel`, `.pv-statusbar` | Vänster verktygslist, höger inspektionspanel, nedre statuslist |
| `32` | `.pv-blad-tabs` | Centrerad underflikskapsel i Steg 5 Blad |
| `40` | `.pv-header`, `.pv-wheel` | Tredelad topplist och högerklickat verktygshjul |
| `45` | `.pv-start` | Heltäckande startvy |
| `48` | `.pv-tara-bar`, `.pv-draft-banner` | Staplade toppbanderoller under topplisten |
| `60` | `.pv-osnap-popover` | Flytande OSNAP-fästmeny |
| `90` | `.pv-autosave-popover` | Popover för autosparning ovanför statuslisten |
| `100` | `.pv-modal-backdrop` | Modala dialoger |
| `160` | `.pv-tooltip` | Direkta hovringstips överst i hela gränssnittet |

---

## 6. Mått, rutnät och layoutmetrik

### 6.1 Globala layoutvariabler (`src/ui/styles/tokens.css` & `layout.css`)

| Variabel | Standardvärde | Beskrivning |
|---|---|---|
| `--pv-header-h` | `52px` | Minsta höjd på `.pv-header` |
| `--pv-top-offset` | `72px` | Vertikalt startläge under topplisten för verktygslist, panel, verktygsrad och stadieinnehåll |
| `--pv-top-offset` (med banderoll) | `122px` / `168px` | Automatiskt ökad höjd när `.has-tara-hud` eller `.has-draft-banner` (`122px`) respektive båda (`.has-tara-hud.has-draft-banner`, `168px`) är aktiva |
| `--pv-extra-banner-h` | `0px` | Reservmått för extra toppbanderoll |
| `--pv-rail-w` | `72px` | Bredd på vänstra CAD-verktygslisten (`.pv-tool-rail-cad`) |
| `--pv-panel-w` | `344px` | Bredd på högra inspektionspanelen (`.pv-panel`) |

### 6.2 Fasta ytor och avstånd

1. **Tredelad svävande header (`.pv-header`):**
   - Placerad `top: 12px; left: 16px; right: 16px`, `gap: 12px`, `justify-content: space-between`.
   - Tre separata `.pv-capsule`-element (`height: 44px`):
     1. **Varumärkeskapsel (`.pv-brand-capsule`):** `max-width: 240px`, `padding: 0 14px`, `gap: 8px` — 18×18 px SVG-ikon + `Plankan` (`Newsreader 600 16px`) + `·` + klickbart/visat projektnamn (`13px`).
     2. **Stegnavigering (`.pv-steps`):** `padding: 4px 6px`, `gap: 2px`, horisontellt rullbar utan rullningslist.
     3. **Snabbåtgärdskapsel (`.pv-header-actions`):** `padding: 4px 6px`, `gap: 4px`, kontextuella åtgärder + panelväxlare (`.pv-panel-toggle-btn`) + hjälpikon (`.pv-help-trigger-btn`, `34 × 34 px`).
2. **Vänster verktygslist (`.pv-tool-rail` / `.pv-tool-rail-cad`):**
   - Placerad `left: 16px; top: var(--pv-top-offset); max-height: calc(100vh - var(--pv-top-offset) - 56px); width: var(--pv-rail-w)` (`72px`), `padding: 6px`.
   - I Steg 5 Blad förskjuts den nedåt till `top: calc(var(--pv-top-offset) + 52px)` med `max-height: calc(100vh - var(--pv-top-offset) - 108px)` för att ge plats åt underflikarna.
3. **Höger inspektionspanel (`.pv-panel`):**
   - Placerad `right: 16px; top: var(--pv-top-offset); bottom: 56px; width: var(--pv-panel-w)` (`344px`), vertikal stapel med `gap: 10px`.
   - Döljs automatiskt när den är tom (`:empty`) eller ihopfälld (`.is-panel-collapsed`), vilket samtidigt expanderar `.pv-map-toolbar`, `.pv-cad-bottom-stack`, `.pv-zoom-pill` och `.pv-detail-drawer` ut till `right: 16px`.
4. **Nedre koordinat- och statuskapslar (`.pv-statusbar`):**
   - Placerad `bottom: 12px; left: 16px; right: 16px`, `gap: 12px`.
   - **Vänster kapsel (`.pv-status-left`):** `height: 36px`, `padding: 0 14px`, `gap: 10px` — visar `N=…`, `E=…`, `Skala 1:…`, och koordinatsystem (t.ex. `EPSG:3011`) separerade med `·` (`opacity: 0.55`).
   - **Höger kapsel (`.pv-status-right`):** `height: 36px`, `padding: 0 6px 0 12px`, `gap: 8px` — autosparningsknapp + popover (`320px` bred), sparnings-/filstatus samt `Om Plankan`.
5. **Övriga steglayouter:**
   - **Steg 2 Teckenförklaring (`.pv-dual-grid`):** `max-width: 1320px`, `padding: calc(var(--pv-top-offset) + 8px) 24px 64px`, rutnät `minmax(0, 1.15fr) minmax(320px, 0.85fr)`, `gap: 20px`.
   - **Steg 4 Granska:** `.pv-granska-card` (`left: 16px; width: min(640px, 50vw)`) + `.pv-granska-summary` (`right: 16px; bottom: 56px; width: 290px`) ovanpå helskärmskartan `.pv-granska-bg`.
   - **Steg 6 Leverera:** `.pv-step5-stage` (`max-width: 1120px`, `margin: calc(var(--pv-top-offset) + 8px) auto 64px`) eller `.pv-dual-grid` med två lika spalter (`repeat(2, minmax(0, 1fr))`).

### 6.3 Responsiva brytpunkter (`responsive.css` & `src/ui/app.ts`)

| Brytpunkt | Mekanism & Källa | Förändring |
|---|---|---|
| **`<= 1200px`** | CSS `@media (max-width: 1200px)` (`responsive.css`) | `--pv-panel-w` krymps från `344px` till `304px`; header `gap: 8px`; `.pv-brand-capsule` `max-width: 190px`; `.pv-step-btn` `padding: 0 9px; font-size: 12px`; tätare `.pv-map-toolbar` med radbrytning; `.pv-cad-bottom-stack` får radbrytande status-/numerikrader; `.pv-tara-ghost` `max-width: 180px`; `.pv-zlayer-presets` blir enspaltig (`1fr`). |
| **`<= 1100px`** | TypeScript `RITA_AUTO_COLLAPSE_WIDTH_PX = 1100` (`src/ui/app.ts`) | I Steg 3 Rita kollapsas högerpanelen (`.is-panel-collapsed`) automatiskt vid inträde eller fönsterförminskning om inte användaren manuellt expanderat den i smalt läge. När bredden passerar `> 1100px` återställs panelen automatiskt. |
| **`<= 899px`** | CSS `@media (max-width: 899px)` (`responsive.css`) | Header bryts till två rader (`.pv-steps` med `order: 3; width: 100%`), `--pv-top-offset` ökas till `118px` (`168px` med en banderoll, `214px` med två); `.pv-dual-grid` går ned till `1fr`; `.pv-zoom-pill` flyttas upp till `top: var(--pv-top-offset)`; `.pv-granska-card` och `.pv-granska-summary` staplas vertikalt (`56 %` topp / `42 %` botten); `.pv-template-grid` och `.pv-start-secondary` blir enspaltiga (`1fr`). |

---

## 7. Kärnkomponenter i gränssnittet

### 7.1 Knappar (`.pv-btn`)

- **Standard / Sekundär (`.pv-btn`):** `height: 36px`, `padding: 0 13px`, `--border-subtle`, `--radius-control` (`8px`), `--bg-surface-solid`, `--text-primary`, `font-weight: 600`. Hover ger `--bg-muted` och `rgba(20, 24, 26, 0.18)` kant.
- **Primär (`.pv-btn-primary`):** `--accent-slate` (`#1F2933`) bakgrund och kant, `--text-inverse` (`#FFFFFF`). Hover ger `--accent-slate-hover` (`#111827`).
- **Spökliknande (`.pv-btn-ghost`):** Transparent bakgrund och kant; hover ger `rgba(31, 41, 51, 0.06)`.
- **Varning (`.pv-btn-warn`):** `--status-warn-bg`, `--status-warn-fg`, `--status-warn-border`.
- **Kompakt (`.pv-btn-sm`):** `height: 30px`, `padding: 0 10px`, `font-size: 12px` (i statuslist `height: 26px; font-size: 11.5px; border-radius: var(--radius-pill)`).
- **Aktiv / Växlad (`.is-active`, `.is-toggled`):** `--accent-sage-bg`, `--accent-sage-fg`, `--accent-sage-border`.
- **Inaktiverad (`:disabled`):** `#E5E7EB`, text `#525C65`, `cursor: not-allowed`.
- **Panelknappar (`.pv-panel .pv-btn-row`):** Staplas i full bredd (`height: 38px`, vänsterställda med `8px` ikongap), medan rader med `.pv-btn-sm` lägger sig horisontellt med `flex-wrap: wrap`.

### 7.2 Kort och ihopfällbara kort (`.pv-card`, `.pv-glass-card`, `.is-collapsed`)

- **Standardkort (`.pv-card`) & glaskort (`.pv-glass-card`):** Pärlglas (`--glass-bg`), `--glass-blur`, `--glass-border`, `--glass-shadow`, `--radius-card` (`12px`), `padding: 14px 16px`.
- **Inuti `.pv-panel`:** Råa kort, tabbbehållare och banderoller lyfts automatiskt till starkt pärlglas (`--glass-bg-strong`). Rubriker blir kompakta versala sektionsetiketter (`11.5px`, `700`, `0.05em`).
- **Ihopfällbara kort (`.pv-card.is-collapsed`, `.pv-card-toggle`):** Rubrikknappen `.pv-card-toggle` visar etikett + högerställd monospace-indikator (`.pv-card-toggle-ind`). I ihopfällt läge minskas padding till `10px 16px` och marginalen under rubriken tas bort.

### 7.3 Segmenterad stegnavigering, panelflikar och Blad-underflikar

- **Stegnavigering (`.pv-steps` + `.pv-step-btn`):** Pillerkapsel med stegen `1 Underlag` → `2 Teckenförklaring` → `3 Rita plan` → `4 Granska` → `5 Blad` → `6 Leverera`, åtskilda av `13×13 px` chevronikoner (`.pv-step-chevron`, `opacity: 0.65`). Aktivt steg (`.is-active`) får `--accent-slate` piller med `--text-inverse`.
- **Blad-underflikar (`.pv-blad-tabs` + `.pv-blad-tab`):** Centrerad svävande pillerkapsel (`left: 50%; transform: translateX(-50%)`) i Steg 5 för `Plankarta`, `Illustrationsplan`, `Volymstudie`, `Solstudie`, `Sektioner` och `Fysisk modell`. Aktiv flik (`.is-active`) får `--accent-sage-bg` med `--accent-sage-fg`.
- **Panelflikar med underlinje (`.pv-panel-tabs` + `.pv-panel-tab`):** `height: 40px`, `border-bottom: 2px solid transparent`; aktiv flik markeras med `--accent-slate` understrykning, medan flik med aktivt urval (`.has-selection`) visar `--accent-sage-fg` och `--accent-sage-border`.
- **Segmenterade lägesflikar (`.pv-mode-tabs` / `.pv-ill-layout-group`):** Infällda piller- eller kontrollgrupper på `--bg-muted` med `--accent-sage-bg` för aktivt läge.

### 7.4 Verktygslist (`.pv-tool-rail`), gruppetiketter och direkta verktygstips (`.pv-tooltip`)

- **2-spaltsrutnät (`.pv-cad-rail`):** `grid-template-columns: repeat(2, 30px)`, `gap: 2px 3px`.
- **Verktygsgrupper (`.pv-rail-group-heading`):** Spänner över båda spalterna (`grid-column: 1 / -1`), `9px` versal `Public Sans 700` med tunn övre avdelare (`1px solid rgba(20, 24, 26, 0.10)`) för grupperna *Välj*, *Gränser*, *Ytor*, *Ändra*, *Mät*.
- **Verktygsknapp (`.pv-rail-tool`):** `30 × 28 px`, `6px` radie, `16 × 16 px` Lucide SVG-ikon samt valfri snabbtangentsbricka (`.pv-rail-kbd`, `7.5px` monospace nere till höger). Aktivt verktyg får `--accent-sage-bg` / `--accent-sage-fg` / `--accent-sage-border`.
- **Direkta hovringstips (`src/ui/tooltip.ts`, `.pv-tooltip`):** Visas omedelbart utan webbläsarfördröjning (`title` tas bort via `setElementTooltip`), positioneras automatiskt med kantkollision (`right` / `left` / `top` / `bottom`, `10px` gap, `8px` marginal), och döljs vid klick tills pekaren lämnat knappen. Renderas i mörk skiffer (`--accent-slate`), `--text-inverse`, `max-width: 300px`, `padding: 7px 11px`, med titel (`.pv-tooltip-head`), tangentbricka (`.pv-tooltip-kbd` på `rgba(255, 255, 255, 0.14)` med `#DCE6DF`) och beskrivning (`.pv-tooltip-desc` i `rgba(255, 255, 255, 0.84)`).

### 7.5 Formulärkontroller

- **Textfält & vallistor (`.pv-input`, `.pv-select`):** `height: 34px` (`36px` inuti `.pv-panel`, `38px` inuti `.pv-modal`, `28px` i `.pv-select-sm` och verktygsrader), `padding: 0 10px`, `--bg-surface-solid`, `--border-subtle`, `--radius-control`.
- **Numeriska fält (`.pv-num-input`):** `width: 78px` (`56px` `.pv-num-input-sm`, `190px` `.pv-num-input-wide`), `height: 28px`, `--font-mono` med `tabular-nums`.
- **Textområde (`.pv-input.pv-textarea`):** `min-height: 54px`, `padding: 8px 10px`, `resize: vertical`.
- **Kryssrutor, radioknappar och skjutreglage:** Global `accent-color: var(--accent-sage-fg)`.
- **Fokusram (`:focus-visible`):** `2px solid var(--accent-sage-border)`, `outline-offset: 2px` (`0` på fält i fokus).

### 7.6 Modaler (`.pv-modal-backdrop`, `.pv-modal`)

- **Bakgrund:** Fullskärmsöverlägg med `rgba(15, 23, 42, 0.28)` och `blur(4px)`.
- **Dialogruta (`.pv-modal`):** `max-width: 560px` (`.pv-help-modal` `640px`, `.pv-tara-modal` `660px`), `max-height: calc(100vh - 32px)`, starkt pärlglas (`--glass-bg-strong`), `--sheet-shadow`, `--radius-card`.
- **Struktur:** Fast huvud (`.pv-modal-header` på `rgba(255, 255, 255, 0.6)` med `Newsreader 20px` titel), rullningsbar kropp (`.pv-modal-body`, `padding: 18px 24px 10px`) och fast sidfot (`.pv-modal-footer`, `padding: 14px 24px 18px`, knapphöjd `38px`).

### 7.7 Statuspiller och valideringsmärken

- **Leveranspiller & märken:** `.pv-pill`, `.pv-readiness-badge`, `.pv-header-readiness-pill` (`--radius-pill`, `12px`, `600`) i varianterna `.is-ok` (`--status-ok-*`), `.is-err` (`--status-err-*`) och `.is-warn` (`--status-warn-*`).
- **Autosparningspiller (`.pv-autosave-btn`):** Föregås av en `7 × 7 px` statuspunkt (`--accent-sage-fg` för webbläsarutkast, `--status-ok-fg` för länkad `.gpkg`-fil via `.is-file`, `--text-secondary` vid `.is-off`).
- **Trafikljus & felrad (`.pv-traffic-light`, `.pv-issue-item`, `.pv-sev-badge`):** I Steg 4 Granska visas sammanfattande statuskort (`.is-green`, `.is-amber`, `.is-red`) samt individuella felrader med `4px` färgad vänsterkant och versala `.pv-sev-badge`-piller (`10.5px`, `700`).
- **Planbeskrivningsmärken (`.pv-pb-badge`):** Monospace-piller (`11px`, `600`) för `'Klar för leverans'` (`.is-ready`), `'Ej klar för leverans'` (`.is-incomplete`) och BFS 2020:8-tema (`.is-tema` i `--accent-slate`).

### 7.8 Inramning av 2D- och 3D-vyer (Viewport Framing)

- **Interaktiva 2D-kart- och CAD-vyer (`.pv-map-viewport`, `.pv-cad-viewport`):** `position: absolute; inset: 0; background: var(--bg-paper); touch-action: none` med kontextberoende pekare (`grab`/`grabbing` för karta/panorering, `crosshair` för ritverktyg, `default` för markering).
- **Tryckarksvyer (`.pv-sheet-viewport`, `.pv-sheet-stage`):** Centrerar ritningsbladet med `padding: 20px 24px` (`12px 16px` i `.pv-ill-viewport`) över `#EEF0F2` (`--bg-sheet-backdrop`). Själva `<canvas>`-arket (`.pv-sheet-canvas`) har `#ffffff` bakgrund, `border-radius: 4px`, `object-fit: contain` och `--sheet-shadow`.
- **3D-volym- och modellvyer (`.pv-3d-viewport`):** Inramad `min-height: 360px` behållare med `margin: 8px 16px 0`, `--bg-surface-solid` (`#FFFFFF`), `border-radius: 4px` och `--sheet-shadow`. I delvyn **Fysisk modell** används `.pv-pm-3d-viewport` med helfyllande höjd i `.pv-pm-stage-body`, skarp `1px` hårlinjekant (`--border-subtle`), `border-radius: 0` och `box-shadow: none`, och dess 2D-skär-/fräsvyer ramas in av `.pv-pm-canvas-wrap` (`--bg-surface-solid`, `--border-subtle`) med centrerad `.pv-pm-2d-canvas`.
