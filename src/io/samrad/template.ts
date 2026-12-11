/**
 * HTML body template builder for Samrådsvy HTML export.
 */

import { CATALOG_ATTRIBUTION } from '../../engine/catalog';
import { NON_BINDING_BANNER } from '../../engine/illustration';
import { formatera } from '../../engine/tal';
import { escapeHtml, type SamradsvyBuiltModel } from './payload';
import { SAMRADSVY_PROTOTYPE_NOTICE } from './types';

export function buildSamradsvyBodyHtml(model: SamradsvyBuiltModel): string {
  const {
    crs,
    plannamn,
    kommun,
    dnr,
    skede,
    keyFigures,
    sunHoursGrid,
    sectionCount,
    usageRowsHtml,
    affectedRowsHtml,
    provRowsHtml,
  } = model;

  return `  <header class="sv-topbar">
    <div>
      <h1 class="sv-brand">Plankan \u2014 ${escapeHtml(plannamn)}</h1>
      <div class="sv-meta">${escapeHtml(kommun)} \u00b7 ${escapeHtml(skede)} \u00b7 Dnr ${escapeHtml(dnr)} \u00b7 <span class="mono">${escapeHtml(crs)}</span></div>
    </div>
    <div class="sv-meta">${escapeHtml(CATALOG_ATTRIBUTION)}</div>
  </header>

  <div class="sv-notice-bar">${escapeHtml(SAMRADSVY_PROTOTYPE_NOTICE)}</div>

  <nav class="sv-nav" aria-label="Samrådsvyer">
    <button type="button" class="sv-tab active" data-tab="karta" id="tab-btn-karta">1. Karta &amp; Jämförelse</button>
    <button type="button" class="sv-tab" data-tab="sektioner" id="tab-btn-sektioner">2. Sektioner (${sectionCount})</button>
    <button type="button" class="sv-tab" data-tab="sol" id="tab-btn-sol">3. Solstudie &amp; Soltimmar</button>
    <button type="button" class="sv-tab" data-tab="nyckeltal" id="tab-btn-nyckeltal">4. Nyckeltal &amp; Bestämmelser</button>
  </nav>

  <main class="sv-main">
    <section class="sv-kpi-strip" aria-label="Sammanfattande nyckeltal">
      <div class="sv-kpi">
        <div class="sv-kpi-label">Planområde</div>
        <div class="sv-kpi-val">${escapeHtml(formatera(keyFigures.planAreaM2, 0))} m\u00b2</div>
      </div>
      <div class="sv-kpi">
        <div class="sv-kpi-label">Kvartersmark / Allmän plats</div>
        <div class="sv-kpi-val">${escapeHtml(formatera(keyFigures.kvartersmarkM2, 0))} / ${escapeHtml(formatera(keyFigures.allmanPlatsM2, 0))} m\u00b2</div>
      </div>
      <div class="sv-kpi">
        <div class="sv-kpi-label">Uppskattad BTA</div>
        <div class="sv-kpi-val">${escapeHtml(formatera(keyFigures.estimatedBtaM2, 0))} m\u00b2</div>
      </div>
      <div class="sv-kpi">
        <div class="sv-kpi-label">Lägenheter (ca)</div>
        <div class="sv-kpi-val">${escapeHtml(formatera(keyFigures.estimatedDwellingCount, 0))} st</div>
      </div>
      <div class="sv-kpi">
        <div class="sv-kpi-label">Friyta \u2265 5 h sol (21 juni)</div>
        <div class="sv-kpi-val">${escapeHtml(formatera(sunHoursGrid.shareGe5hPct, 1))} %</div>
      </div>
    </section>

    <!-- TAB 1: Karta & Jämförelse + Vad gäller här? -->
    <section class="sv-panel" id="panel-karta" data-panel="karta">
      <div class="sv-grid-map">
        <div>
          <div class="sv-toolbar">
            <div class="sv-slider-wrap">
              <label for="compare-slider"><strong>Plankarta \u2194 Illustrationsplan:</strong></label>
              <input type="range" id="compare-slider" min="0" max="100" value="0" />
              <span id="compare-pct" class="mono">0 %</span>
            </div>
            <button type="button" class="sv-btn" id="btn-cmp-0">Plankarta</button>
            <button type="button" class="sv-btn" id="btn-cmp-50">50 / 50</button>
            <button type="button" class="sv-btn" id="btn-cmp-100">Illustrationsplan</button>
            <button type="button" class="sv-btn" id="btn-3d-iso">3D Byggrätt</button>
            <button type="button" class="sv-btn" id="btn-zoom-in" title="Zooma in">+</button>
            <button type="button" class="sv-btn" id="btn-zoom-out" title="Zooma ut">\u2212</button>
            <button type="button" class="sv-btn" id="btn-zoom-reset">Återställ</button>
          </div>
          <div class="sv-map-stage" id="map-stage">
            <svg id="samrad-map-svg" preserveAspectRatio="xMidYMid meet" aria-label="Interaktiv plankarta och illustrationsplan">
              <defs id="samrad-map-defs">
                <clipPath id="cmp-clip" clipPathUnits="userSpaceOnUse">
                  <rect id="cmp-clip-rect" x="0" y="0" width="0" height="0" />
                </clipPath>
              </defs>
              <g id="layer-plankarta"></g>
              <g id="layer-illustration"></g>
              <g id="layer-3d-iso" style="display:none"></g>
              <g id="layer-click-marker"></g>
            </svg>
            <div class="sv-divider-line" id="compare-divider" style="display:none"></div>
            <div class="sv-illu-badge" id="illu-badge" style="display:none">${escapeHtml(NON_BINDING_BANNER)}</div>
          </div>
        </div>

        <aside class="sv-side" aria-label="Vad gäller här?">
          <h2 class="sv-sec-head">Vad gäller här?</h2>
          <div id="inspect-panel">
            <div class="sv-card">
              <strong>Klicka på plankartan</strong>
              <p style="margin:6px 0 0 0">Klicka på valfri yta, linje eller punkt i kartan för att se gällande planbestämmelser, vertikal avgränsning (3D) och motiv ur planbeskrivningen.</p>
            </div>
          </div>
        </aside>
      </div>
    </section>

    <!-- TAB 2: Sektioner -->
    <section class="sv-panel" id="panel-sektioner" data-panel="sektioner" hidden>
      <div class="sv-surface">
        <h2 class="sv-sec-head">Höjdsektioner (RH 2000)</h2>
        <div class="sv-toolbar" style="margin-bottom:14px" id="section-controls"></div>
        <div id="section-svg-host" style="background:var(--bg-paper);border:var(--glass-border);border-radius:var(--radius-control);overflow:hidden;min-height:320px"></div>
      </div>
    </section>

    <!-- TAB 3: Solstudie & Soltimmar -->
    <section class="sv-panel" id="panel-sol" data-panel="sol" hidden>
      <div class="sv-sun-grid-wrap">
        <div class="sv-surface">
          <h2 class="sv-sec-head">Skuggstudie (svensk tid)</h2>
          <div class="sv-toolbar" style="margin-bottom:12px">
            <label for="sun-date-select"><strong>Datum:</strong></label>
            <select id="sun-date-select" class="sv-btn"></select>
            <label for="sun-hour-slider"><strong>Tid:</strong></label>
            <input type="range" id="sun-hour-slider" min="0" max="3" value="1" />
            <span id="sun-time-readout" class="mono">12:00</span>
          </div>
          <div id="sun-info-line" class="mono" style="font-size:12px;margin-bottom:8px"></div>
          <svg id="sun-shadow-svg" style="width:100%;height:380px;background:var(--bg-paper);border:var(--glass-border);border-radius:var(--radius-control);display:block"></svg>
          <p style="font-size:12px;margin:8px 0 0 0;color:var(--text-secondary)">
            Grå: befintlig skugga \u00b7 Lila: tillkommande skugga av ny byggrätt (underjordiska delar exkluderade).
          </p>
        </div>

        <div class="sv-surface">
          <h2 class="sv-sec-head">Soltimmeskarta (Boverket \u2265 5 h)</h2>
          <div class="sv-card sv-card-oliv" style="margin-bottom:12px">
            <strong>Friyta inom planområde (${escapeHtml(sunHoursGrid.dateIso)}, kl 07\u201319):</strong>
            <div class="mono" style="margin-top:4px">
              Totalt ${escapeHtml(formatera(sunHoursGrid.openAreaM2, 0))} m\u00b2 \u00b7
              \u2265 5 h sol: ${escapeHtml(formatera(sunHoursGrid.areaGe5hM2, 0))} m\u00b2 (${escapeHtml(formatera(sunHoursGrid.shareGe5hPct, 1))} %)
            </div>
          </div>
          <svg id="sun-hours-svg" style="width:100%;height:380px;background:var(--bg-paper);border:var(--glass-border);border-radius:var(--radius-control);display:block"></svg>
          <div id="sun-hours-readout" class="mono" style="font-size:12px;margin-top:8px;color:var(--text-secondary)">Klicka i soltimmeskartan för exakt antal soltimmar per punkt.</div>
        </div>
      </div>
    </section>

    <!-- TAB 4: Nyckeltal & Bestämmelser -->
    <section class="sv-panel" id="panel-nyckeltal" data-panel="nyckeltal" hidden>
      <div class="sv-surface">
        <h2 class="sv-sec-head">Arealsammanställning &amp; Nyckeltal</h2>
        <table class="sv-table">
          <thead><tr><th>Beteckning</th><th>Användningsform</th><th>Area</th><th>Andel</th></tr></thead>
          <tbody>${usageRowsHtml || '<tr><td colspan="4">Inga användningsområden.</td></tr>'}</tbody>
        </table>
        ${
          affectedRowsHtml
            ? `<h2 class="sv-sec-head">Berörda fastigheter (5 kap. 9 \u00a7 PBL)</h2>
               <table class="sv-table">
                 <thead><tr><th>Fastighet</th><th>Relation</th><th>Berörd area</th><th>Användning</th></tr></thead>
                 <tbody>${affectedRowsHtml}</tbody>
               </table>`
            : ''
        }
        <h2 class="sv-sec-head">Planbestämmelser (1-till-1)</h2>
        <table class="sv-table">
          <thead><tr><th>Beteckning</th><th>Kategori</th><th>Bestämmelseformulering</th></tr></thead>
          <tbody>${provRowsHtml || '<tr><td colspan="3">Inga synkroniserade planbestämmelser.</td></tr>'}</tbody>
        </table>
      </div>
    </section>
  </main>

  <footer class="sv-footer">
    <span>${escapeHtml(CATALOG_ATTRIBUTION)}</span>
    <span>${escapeHtml(SAMRADSVY_PROTOTYPE_NOTICE)}</span>
  </footer>`;
}
