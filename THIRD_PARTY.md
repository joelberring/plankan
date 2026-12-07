# Tredjepartslicenser och källor (THIRD_PARTY.md)

Planverktyget är licensierat under **GNU General Public License v3.0 (GPL-3.0)** (se `LICENSE`).
Samtliga beroenden nedan är verifierade i `node_modules/*/package.json` samt respektive `LICENSE`-fil och är förenliga med GPL-3.0.

## 1. Källkod från systerprojekt (Joel Berring)

| Projekt | Licens | Commit | Användning |
|---|---|---|---|
| `github.com/joelberring/floden` | GPL-3.0 | `4c4778ebe97e4e0052ade31077d1f537d281d73a` | Svenska tal (`src/engine/tal.ts` ← `webb/src/tal.ts`), SWEREF 99-projektion (`src/engine/sweref.ts` ← `webb/src/sweref.ts`), lagerpanel (`src/ui/panels/layerPanel.ts` ← `webb/src/karta/lager.ts`, `lagerpanel.ts`), snappning & följ kant (`src/engine/snap.ts` ← `webb/src/karta/snap.ts`, `foljkant.ts`), ritverktyg/historik/tangenter (`src/ui/tools/drawController.ts` ← `webb/src/karta/ritverktyg.ts`, `linjeverktyg.ts`, `historik.ts`, `tangenter.ts`), 3D-volymscen & koordinat/takgeometri (`src/three/volumeScene.ts` ← `webb/src/vy3d/{koord,tak,geometri,planyta,scen}.ts`), solposition & solval (`src/engine/sol.ts` ← `src/dagsljus/solposition.py`, `webb/src/flode/solval.ts`). Ursprungshuvud (`repo @ commit`) behålls i respektive fil. |
| `github.com/joelberring/otid` | MIT | `c6f5ef58f8c4adc9ffede75917c770ccf2454b8a` | PDF-ritbackend (`src/render/pdfBackend.ts` ← `packages/print-pdf/src/pdf-canvas.ts`, `fonts.ts`, `paint.ts`, `write-pdf.ts`), nodning & polygonisering (`src/engine/topology.ts` ← `packages/map-revision/src/faces/{node,polygonize}.ts`), glappslutning (`src/engine/magicfill.ts` ← `packages/map-revision/src/faces/{close-gaps,bridge-gaps}.ts`), fyll över & 3-klicksrektangel (`src/engine/cadops.ts` ← `packages/map-revision/src/fill-over.ts`, `apps/web/src/components/map-project/map-project-click-tools.ts`), verktygslist (`src/ui/tools/toolRail.ts` ← `map-project-tool-rail.tsx`), högerklickshjul (`src/ui/tools/toolWheel.ts` ← `map-project-tool-wheel.tsx`), kortkommandon (`src/ui/tools/shortcuts.ts` ← `use-map-project-shortcuts.ts`), DXF-tolkning & Stockholms baskartelager (`src/io/dxf.ts` ← `packages/map-revision/src/{vector-parse,dxf-curves,vector-import,stockholm-layers}.ts`). Ursprungshuvud (`repo @ commit`) behålls i respektive fil. |

## 2. Typsnitt och offentliga data

| Resurs | Licens / Källa | Verifierad källa | Anmärkning |
|---|---|---|---|
| **Arimo** (`@fontsource/arimo@5.3.1` WOFF2 + statiska TTF `Arimo-{Regular,Bold,Italic,BoldItalic}.ttf`) | **SIL Open Font License 1.1 (OFL-1.1)** | Verifierad i `node_modules/@fontsource/arimo/LICENSE` samt `github.com/googlefonts/arimo/blob/main/OFL.txt`. | Metrisk ersättare för Arial (proprietärt Arial bäddas aldrig in). Innehåller `åäöÅÄÖ`, nedsänkta siffror `₀–₉`, `–`, `—`, `·`, `²`, `³`, `−`. (Tidigare Arimo-utgåvor använde Apache-2.0; aktuell utgåva i `@fontsource/arimo@5.3.1` och `googlefonts/arimo` är OFL-1.1.) |
| **Boverkets Planbestämmelsekatalog (Release 7, 20251201)** | Offentliga föreskriftsdata (Boverket) | `Källa: Boverket, Planbestämmelsekatalogen` | Används för aktiva planbestämmelser och validering (F1+). |

## 3. Körtidsberoenden (`dependencies`)

| Paket | Version | Licens | Syfte |
|---|---|---|---|
| `@fontsource/arimo` | `5.3.1` | `OFL-1.1` | Inbäddade WOFF2-typsnitt för webbgränssnittet |
| `@mlightcad/libredwg-web` | `0.9.10` | `GPL-3.0` | GNU LibreDWG kompilerad till WebAssembly för 100 % offline-import av binär `.dwg`-grundkarta i Web Worker (`src/io/dwg.ts`, inbäddad som gzippad WASM i `dist/planverktyget.html`) |
| `@pdf-lib/fontkit` | `1.1.1` | `MIT` | TTF-inbäddning, subsetting och exakt glyfmätning |
| `clipper2-js` | `1.2.4` | `BSL-1.0` (Boost Software License) | Exakt parallellförskjutning och robusta polygonoperationer |
| `earcut` | `3.2.4` | `ISC` | Triangulering av polygoner med hål för 3D-tak |
| `fflate` | `0.8.4` | `MIT` | Synkron gzip-dekomprimering (`gunzipSync`) och ZIP-paketering |
| `idb-keyval` | `6.3.0` | `Apache-2.0` | IndexedDB-lagring av utkast och `grundkarta.gpkg`-cache |
| `lucide` | `1.88.0` | `ISC` | Träskakade SVG-ikoner |
| `pdf-lib` | `1.17.1` | `MIT` | Vektor-PDF-generering med `/BM /Multiply` och sökbar text |
| `polygon-clipping` | `0.15.7` | `MIT` | Exakt union, differens och snitt på polygoner |
| `proj4` | `2.23.0` | `MIT` | Koordinattransformation för RT 90 ↔ SWEREF 99 |
| `rbush` | `4.0.1` | `MIT` | R-träd för spatialt index och snabb träffsökning |
| `robust-predicates` | `3.0.3` | `Unlicense` | Exakta geometriska predikat i `float64` |
| `sql.js` | `1.17.0` | `MIT` | SQLite i WebAssembly för GeoPackage 1.3 |
| `three` | `0.187.0` | `MIT` | 3D-volymstudie (`WebGLRenderer`, `PerspectiveCamera`) |

## 4. Utvecklings- och testberoenden (`devDependencies`)

| Paket | Version | Licens | Syfte |
|---|---|---|---|
| `@playwright/test` | `1.65.2` | `Apache-2.0` | E2E- och offline-tester i Microsoft Edge (`file://`) |
| `@types/earcut` | `3.0.0` | `MIT` | TypeScript-typer för `earcut` |
| `@types/pixelmatch` | `5.2.6` | `MIT` | TypeScript-typer för `pixelmatch` |
| `@types/pngjs` | `6.0.5` | `MIT` | TypeScript-typer för `pngjs` |
| `@types/proj4` | `2.19.0` | `MIT` | TypeScript-typer för `proj4` |
| `@types/rbush` | `4.0.0` | `MIT` | TypeScript-typer för `rbush` |
| `@types/sql.js` | `1.16.1` | `MIT` | TypeScript-typer för `sql.js` |
| `@types/three` | `0.187.0` | `MIT` | TypeScript-typer för `three` |
| `eslint` | `10.16.0` | `MIT` | Statisk kodkontroll |
| `jsdom` | `31.0.1` | `MIT` | DOM-hjälp i enhetstester |
| `pdfjs-dist` | `6.5.438` | `Apache-2.0` | PDF-rasterisering (150 dpi) i visuella tester |
| `pixelmatch` | `8.0.0` | `ISC` | Pixeljämförelse mot referensbilder |
| `pngjs` | `7.0.0` | `MIT` | PNG-läsning/skrivning i visuella tester |
| `typescript` | `5.8.3` | `Apache-2.0` | TypeScript-kompilator (`strict: true`) |
| `typescript-eslint` | `8.74.0` | `MIT` | TypeScript-regler för ESLint |
| `vite` | `8.4.1` | `MIT` | Byggverktyg (`rolldown` + `oxc`) |
| `vite-plugin-singlefile` | `2.3.4` | `MIT` | Paketering till en fristående HTML-fil |
| `vitest` | `5.1.2` | `MIT` | Enhets- och facittester |
