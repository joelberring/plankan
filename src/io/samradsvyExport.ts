/**
 * Standalone, zero-dependency offline Consultation View ("Samrådsvy") HTML exporter.
 *
 * Produces a single self-contained `samradsvy.html` file that opens directly via `file://`
 * with 0 external CDN/network requests, styled strictly per the **Nordisk Arkitektstudio — Alternativ 2**
 * design system (`#F8F9FA` paper, `#EEF0F2` backdrop, pearl-glass cards, `#1F2933` slate & `#DCE6DF`/`#2E6B55`
 * sage accents, WCAG AA contrast, 100% Swedish UI).
 *
 * Embeds all 4 consultation capabilities:
 *  1. "Vad gäller här?" click-to-inspect provisions + planbeskrivning motives
 *  2. Plankarta <-> Illustrationsplan comparison slider (+ 3D isometric byggrätt)
 *  3. Elevation cross-sections (`sectionProfiles`)
 *  4. Interactive Sun study & Soltimmeskarta (>= 5 h guideline)
 */

import { SAMRADSVY_CLIENT_ANALYSIS_SCRIPT } from './samrad/clientAnalysisScript';
import { SAMRADSVY_CLIENT_MAP_SCRIPT } from './samrad/clientMapScript';
import { buildSamradsvyModel, escapeHtml } from './samrad/payload';
import { SAMRADSVY_CSS } from './samrad/styles';
import { buildSamradsvyBodyHtml } from './samrad/template';
import { type SamradsvyExportOptions } from './samrad/types';

export {
  SAMRADSVY_PROTOTYPE_NOTICE,
  type SamradsvyAffectedProperty,
  type SamradsvyExportOptions,
  type SamradsvyKeyFigures,
  type SamradsvyPlanSection,
  type SamradsvyProvisionLink,
  type SamradsvyUsageBreakdown,
} from './samrad/types';

export function buildSamradsvyHtml(opts: SamradsvyExportOptions): string {
  const model = buildSamradsvyModel(opts);
  const bodyHtml = buildSamradsvyBodyHtml(model);

  return `<!DOCTYPE html>
<html lang="sv">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(model.plannamn)} — Samrådsvy</title>
  <style>
${SAMRADSVY_CSS}
  </style>
</head>
<body>
${bodyHtml}

  <script id="samradsvy-data" type="application/json">${model.jsonString}</script>
  <script>
  (function() {
${SAMRADSVY_CLIENT_MAP_SCRIPT}

${SAMRADSVY_CLIENT_ANALYSIS_SCRIPT}
  })();
  </script>
</body>
</html>`;
}
