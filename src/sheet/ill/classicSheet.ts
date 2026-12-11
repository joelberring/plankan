import {
  computeLayoutGeometry,
  computeOverviewExtent,
  getProfile,
  gridIntervalM,
  NON_BINDING_BANNER,
  NON_BINDING_SUBTITLE,
  sbkScalebarLengthM,
  wrapParagraphLines,
  type IllustrationStyle,
  type PlanProject,
  type SheetDisplayOptions,
  type SheetLayoutConfig,
  type StudioResolvedTheme,
} from '../../engine';
import type { MapPainter } from '../../render/mapPainter';
import {
  renderMapToPainter,
  type GrundkartaLayerRenderItem,
  type MapViewport,
  type WorldBBox,
} from '../../render/mapView';
import { createFontkitTextMeasurer } from '../textLayout';
import { drawNorthArrow, drawScalebar, drawVectorIllustrationSwatch } from './swatches';

export interface ClassicIllustrationChromeParams {
  readonly painter: MapPainter;
  readonly project: PlanProject;
  readonly planLayers: PlanProject['layers'];
  readonly grundkartaLayers: readonly GrundkartaLayerRenderItem[];
  readonly config: SheetLayoutConfig;
  readonly effectiveStyleId: string;
  readonly theme: StudioResolvedTheme;
  readonly st: IllustrationStyle;
  readonly mapBox: readonly [number, number, number, number];
  readonly mapVp: MapViewport;
  readonly effectiveScale: number;
  readonly rawBounds: WorldBBox;
  readonly displayOptions: SheetDisplayOptions;
}

export function drawClassicIllustrationChrome(params: ClassicIllustrationChromeParams): void {
  const {
    painter,
    project,
    planLayers,
    grundkartaLayers,
    config,
    effectiveStyleId,
    theme,
    st,
    mapBox,
    mapVp,
    effectiveScale,
    rawBounds,
    displayOptions,
  } = params;

  const profile = getProfile(config.profileId);
  const measurer = createFontkitTextMeasurer();
  const boxes = computeLayoutGeometry(config, true);

  const headerBox = boxes['header'];
  const legendBox = boxes['legend'];
  const overviewBox = boxes['overview'];
  const titleBox = boxes['titleblock'];
  const scalebarBox = boxes['scalebar'];
  const northBox = boxes['north_arrow'];

  // Scalebar & north arrow inside map box
  drawScalebar(
    painter,
    scalebarBox,
    sbkScalebarLengthM(effectiveScale),
    effectiveScale,
    effectiveStyleId === 'kvall' ? '#EAE6DC' : theme.text,
    theme.paper,
  );
  drawNorthArrow(
    painter,
    northBox,
    effectiveStyleId === 'kvall' ? '#EAE6DC' : theme.text,
  );

  // Subtle coordinate labels along top & left map frame
  const centerE = mapVp.centerE;
  const centerN = mapVp.centerN;
  const stepM = gridIntervalM(effectiveScale, config.profileId);
  const mapHalfWM = (mapBox[2] * 0.5 * effectiveScale) / 1000.0;
  const mapHalfHM = (mapBox[3] * 0.5 * effectiveScale) / 1000.0;
  painter.save();
  painter.setFont(5.8, { bold: false, family: 'Arimo' });
  painter.setStroke('#2E3338', 0.25, 0.65);
  for (
    let gx = Math.ceil((centerE - mapHalfWM) / stepM) * stepM;
    gx <= centerE + mapHalfWM;
    gx += stepM
  ) {
    const lx = mapBox[0] + mapBox[2] * 0.5 + ((gx - centerE) * 1000.0) / effectiveScale;
    if (lx > mapBox[0] + 6 && lx < mapBox[0] + mapBox[2] - 6) {
      painter.drawText(`${Math.round(gx)}`, lx, mapBox[1] - 1.2, {
        align: 'center',
        baseline: 'bottom',
        colorHex: '#4A5056',
      });
    }
  }
  for (
    let gy = Math.ceil((centerN - mapHalfHM) / stepM) * stepM;
    gy <= centerN + mapHalfHM;
    gy += stepM
  ) {
    const ly = mapBox[1] + mapBox[3] * 0.5 - ((gy - centerN) * 1000.0) / effectiveScale;
    if (ly > mapBox[1] + 6 && ly < mapBox[1] + mapBox[3] - 6) {
      painter.drawText(`${Math.round(gy)}`, mapBox[0] - 1.2, ly, {
        align: 'right',
        baseline: 'middle',
        colorHex: '#4A5056',
      });
    }
  }
  painter.restore();

  // Map outer frame
  painter.save();
  painter.setStroke('#1E2429', 0.35, 1.0);
  painter.beginPath();
  painter.rect(mapBox[0], mapBox[1], mapBox[2], mapBox[3]);
  painter.stroke();
  painter.restore();

  const meta = project.metadata;
  const kommun = (
    meta?.kommunnamn ||
    String(profile.layoutStyle['authority_name'] ?? profile.authorityName ?? 'Kommun')
  ).toUpperCase();
  const dept = String(
    profile.layoutStyle['department_name'] ?? profile.departmentName ?? 'Stadsbyggnadskontoret',
  ).toUpperCase();

  // 2. Sidebar header + NON_BINDING_BANNER + NON_BINDING_SUBTITLE
  {
    const [hx, hy, hw, hh] = headerBox;
    painter.save();
    painter.setStroke('#CCCCCC', 0.25, 1.0);
    painter.setFill('#FFFFFF', 1.0);
    painter.beginPath();
    painter.rect(hx, hy, hw, hh);
    painter.fill('nonzero');
    painter.stroke();

    const pad = 2.8;
    let cy = hy + pad;
    painter.setFont(6.5, { bold: true, family: 'Arimo' });
    painter.drawText(`${kommun} \u2014 ${dept}`, hx + pad, cy, {
      align: 'left',
      baseline: 'top',
      colorHex: st.muted,
    });
    cy += 3.6;

    painter.setFont(12.5, { bold: true, family: 'Arimo' });
    const titleLines = wrapParagraphLines(
      meta?.plannamn || 'Detaljplan',
      hw - 2 * pad,
      12.5,
      measurer,
    );
    for (const line of titleLines.slice(0, 2)) {
      painter.drawText(line, hx + pad, cy, {
        align: 'left',
        baseline: 'top',
        colorHex: st.text,
      });
      cy += 4.8;
    }

    painter.setFont(7.2, { bold: false, family: 'Arimo' });
    painter.drawText(`Illustrationsplan \u00b7 ${theme.label}`, hx + pad, cy, {
      align: 'left',
      baseline: 'top',
      colorHex: st.muted,
    });
    cy += 4.2;

    // Non-binding stamp box
    const stampH = 7.0;
    painter.setFill(st.stamp_bg, 1.0);
    painter.setStroke(st.stamp_border, 0.25, 1.0);
    painter.beginPath();
    painter.rect(hx + pad, cy, hw - 2 * pad, stampH);
    painter.fill('nonzero');
    painter.stroke();

    painter.setFill(st.accent, 1.0);
    painter.beginPath();
    painter.rect(hx + pad, cy, 1.3, stampH);
    painter.fill('nonzero');

    painter.setFont(7.2, { bold: true, family: 'Arimo' });
    painter.drawText(NON_BINDING_BANNER, hx + pad + 2.6, cy + stampH * 0.5, {
      align: 'left',
      baseline: 'middle',
      colorHex: st.stamp_text,
    });
    cy += stampH + 2.0;

    painter.setFont(6.6, { bold: false, family: 'Arimo' });
    const subLines = wrapParagraphLines(
      `${NON_BINDING_SUBTITLE} Endast plankartan med planbest\u00e4mmelser \u00e4r juridiskt bindande.`,
      hw - 2 * pad,
      6.6,
      measurer,
    );
    for (const line of subLines) {
      if (cy + 2.8 > hy + hh - 1.0) break;
      painter.drawText(line, hx + pad, cy, {
        align: 'left',
        baseline: 'top',
        colorHex: st.muted,
      });
      cy += 2.9;
    }
    painter.restore();
  }

  // 3. Legend box
  {
    const [lx, ly, lw, lh] = legendBox;
    painter.save();
    painter.setStroke('#CCCCCC', 0.25, 1.0);
    painter.setFill('#FFFFFF', 1.0);
    painter.beginPath();
    painter.rect(lx, ly, lw, lh);
    painter.fill('nonzero');
    painter.stroke();

    const pad = 2.8;
    let cy = ly + pad;
    painter.setFont(8.2, { bold: true, family: 'Arimo' });
    painter.drawText('TECKENF\u00d6RKLARING', lx + pad, cy, {
      align: 'left',
      baseline: 'top',
      colorHex: st.text,
    });
    cy += 3.8;
    painter.setStroke(st.accent, 0.45, 1.0);
    painter.beginPath();
    painter.moveTo(lx + pad, cy);
    painter.lineTo(lx + lw - pad, cy);
    painter.stroke();
    cy += 2.2;

    const groups: ReadonlyArray<
      readonly [string, ReadonlyArray<readonly [string, string]>]
    > = [
      [
        'BEBYGGELSE',
        [
          ['building_pitched', 'Byggnad, tak med nock och skugga'],
          ['accessory', 'Komplementbyggnad'],
        ],
      ],
      [
        'GATA OCH H\u00c5RDGJORT',
        [
          ['street_curb', 'K\u00f6rbana, trottoar och kantsten'],
          ['plaza', 'Torg / h\u00e5rdgjord plats'],
          ['footpath', 'G\u00e5ng- och cykelv\u00e4g'],
        ],
      ],
      [
        'GR\u00d6NSKA OCH VATTEN',
        [
          ['courtyard', 'G\u00e5rd / gr\u00f6nyta'],
          ['park', 'Park / naturmark'],
          ['tree', 'Tr\u00e4d'],
          ['water', 'Vatten'],
        ],
      ],
      [
        'ORIENTERING',
        [
          ['entrance', 'Entr\u00e9'],
          ['plan_border', 'Planomr\u00e5desgr\u00e4ns (orienterande)'],
        ],
      ],
    ];

    for (const [gTitle, rows] of groups) {
      if (cy + 4.5 > ly + lh - pad) break;
      painter.setFont(6.2, { bold: true, family: 'Arimo' });
      painter.drawText(gTitle, lx + pad, cy, {
        align: 'left',
        baseline: 'top',
        colorHex: st.muted,
      });
      cy += 3.0;

      for (const [kind, lbl] of rows) {
        if (cy + 3.6 > ly + lh - pad) break;
        const swW = 8.2;
        const swH = 3.2;
        painter.save();
        painter.setFill(st.paper, 1.0);
        painter.beginPath();
        painter.rect(lx + pad, cy - 0.1, swW + 0.4, swH + 0.2);
        painter.fill('nonzero');
        painter.restore();
        drawVectorIllustrationSwatch(painter, kind, st, lx + pad + 0.2, cy, swW, swH);

        painter.setFont(6.8, { bold: false, family: 'Arimo' });
        painter.drawText(lbl, lx + pad + swW + 2.4, cy + swH * 0.5, {
          align: 'left',
          baseline: 'middle',
          colorHex: st.text,
        });
        cy += 4.1;
      }
      cy += 1.2;
    }
    painter.restore();
  }

  // 4. Overview box ("LÄGESKARTA")
  {
    const [ox, oy, ow, oh] = overviewBox;
    painter.save();
    painter.setStroke('#CCCCCC', 0.25, 1.0);
    painter.setFill('#FFFFFF', 1.0);
    painter.beginPath();
    painter.rect(ox, oy, ow, oh);
    painter.fill('nonzero');
    painter.stroke();

    painter.setFont(7.2, { bold: true, family: 'Arimo' });
    painter.drawText('L\u00c4GESKARTA', ox + 2.6, oy + 2.0, {
      align: 'left',
      baseline: 'top',
      colorHex: st.text,
    });

    const mapArea: readonly [number, number, number, number] = [
      ox + 2.2,
      oy + 6.0,
      ow - 4.4,
      oh - 8.2,
    ];
    const mainMapSpanM = (Math.max(mapBox[2], mapBox[3]) * effectiveScale) / 1000.0;
    const ovExt = computeOverviewExtent(rawBounds, mainMapSpanM, mapArea[2], mapArea[3]);
    const ovScale = Math.max(
      ((ovExt[2] - ovExt[0]) * 1000.0) / Math.max(1, mapArea[2]),
      ((ovExt[3] - ovExt[1]) * 1000.0) / Math.max(1, mapArea[3]),
    );
    const ovVp: MapViewport = {
      boxMm: mapArea,
      centerE: 0.5 * (ovExt[0] + ovExt[2]),
      centerN: 0.5 * (ovExt[1] + ovExt[3]),
      scale: ovScale,
      originE: centerE,
      originN: centerN,
      fs: 0.6,
    };
    renderMapToPainter(
      painter,
      {
        planLayers: {
          ...planLayers,
          anvandningsomrade: [],
          egenskapsomrade: [],
          egenskapslinje: [],
          egenskapspunkt: [],
          administrativ_bestammelse: [],
        },
        grundkartaLayers,
        profileId: config.profileId,
        showGrid: false,
        showGridLabels: false,
        showPlanLabels: false,
        showGrundkartaLabels: true,
      },
      ovVp,
    );

    // Highlight main map frame on overview
    const rw = ((mapBox[2] * effectiveScale) / 1000.0) * (1000.0 / ovScale);
    const rh = ((mapBox[3] * effectiveScale) / 1000.0) * (1000.0 / ovScale);
    const rcx = mapArea[0] + mapArea[2] * 0.5;
    const rcy = mapArea[1] + mapArea[3] * 0.5;
    painter.setStroke(st.accent, 0.55, 0.9);
    painter.beginPath();
    painter.rect(rcx - rw * 0.5, rcy - rh * 0.5, rw, rh);
    painter.stroke();

    painter.setStroke('#B8B4AA', 0.25, 1.0);
    painter.beginPath();
    painter.rect(mapArea[0], mapArea[1], mapArea[2], mapArea[3]);
    painter.stroke();
    painter.restore();
  }

  // 5. Titleblock
  {
    const [tx, ty, tw, th] = titleBox;
    painter.save();
    painter.setStroke('#1E2429', 0.35, 1.0);
    painter.setFill('#FFFFFF', 1.0);
    painter.beginPath();
    painter.rect(tx, ty, tw, th);
    painter.fill('nonzero');
    painter.stroke();

    const pad = 2.8;
    let cy = ty + pad;
    painter.setFont(6.5, { bold: true, family: 'Arimo' });
    painter.drawText(`${kommun} \u2014 ${dept}`, tx + pad, cy, {
      align: 'left',
      baseline: 'top',
      colorHex: st.text,
    });
    cy += 3.6;

    painter.setFont(9.5, { bold: true, family: 'Arimo' });
    painter.drawText(meta?.plannamn || 'Detaljplan', tx + pad, cy, {
      align: 'left',
      baseline: 'top',
      colorHex: st.text,
    });
    cy += 5.0;

    painter.setStroke('#CCCCCC', 0.25, 1.0);
    painter.beginPath();
    painter.moveTo(tx + pad, cy);
    painter.lineTo(tx + tw - pad, cy);
    painter.stroke();
    cy += 2.2;

    const dnr = meta?.diarienummer || '—';
    const akt = meta?.aktbeteckning || '—';
    const skede = displayOptions.forfarande || meta?.skede || 'Samr\u00e5d';
    const crsPlan = meta?.crs_plan || project.crs || 'EPSG:3011';
    const crsHojd = meta?.crs_hojd || 'RH 2000';
    const gkDatum = meta?.grundkarta_datum || '—';

    const rows: ReadonlyArray<readonly [string, string]> = [
      ['Tillh\u00f6r detaljplan', `${dnr} / Akt: ${akt}`],
      ['Skede / Skala', `${skede} \u00b7 Skala 1:${effectiveScale} (${config.pageFormat})`],
      ['Koordinatsystem', `Plan: ${crsPlan} \u00b7 H\u00f6jd: ${crsHojd}`],
      ['Grundkarta', gkDatum],
    ];
    for (const [k, v] of rows) {
      if (cy + 3.2 > ty + th - 4.0) break;
      painter.setFont(6.2, { bold: true, family: 'Arimo' });
      painter.drawText(k, tx + pad, cy, { align: 'left', baseline: 'top', colorHex: st.text });
      painter.setFont(6.2, { bold: false, family: 'Arimo' });
      painter.drawText(v, tx + pad + 26.0, cy, {
        align: 'left',
        baseline: 'top',
        colorHex: st.text,
      });
      cy += 3.4;
    }

    painter.setFont(5.6, { bold: false, family: 'Arimo' });
    painter.drawText('K\u00e4lla: Boverket, Planbest\u00e4mmelsekatalogen', tx + pad, ty + th - 2.4, {
      align: 'left',
      baseline: 'bottom',
      colorHex: st.muted,
    });
    painter.restore();
  }
}
