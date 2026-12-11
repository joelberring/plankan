import {
  legendSwatches,
  listStudioAreaMaterials,
  resolveStudioTheme,
  STUDIO_DETAIL_KIND_LABELS,
  STUDIO_HATCH_LABELS,
  STUDIO_LINE_KIND_LABELS,
  STUDIO_TEXT_STYLE_LABELS,
  STUDIO_TREE_KIND_LABELS,
  type IllustrationStudioDocument,
  type StudioDetailKind,
  type StudioHatchPattern,
  type StudioItemCategory,
  type StudioLineKind,
  type StudioTextStyle,
  type StudioTreeKind,
} from '../../../engine';
import { I18N_SV } from '../../i18n-sv';
import {
  makeLabeledCheckbox,
  makeSelectField,
  makeSliderField,
  STUDIO_CATEGORY_LABELS,
} from './illustrationsplanHelpers';
import type { IllStudioTool, StudioToolDefaults } from './types';

export interface StudioInspectorCallbacks {
  getDoc: () => IllustrationStudioDocument;
  onLiveChange: (next: IllustrationStudioDocument) => void;
  onCommitChange: (next: IllustrationStudioDocument, resyncPanel?: boolean) => void;
  onDeselect: () => void;
  onDeleteSelected: () => void;
}

export function renderStudioInspectorPanel(
  panelEl: HTMLElement,
  doc: IllustrationStudioDocument,
  activeTool: IllStudioTool,
  selectedItem: { kind: StudioItemCategory; id: string } | null,
  defaults: StudioToolDefaults,
  cb: StudioInspectorCallbacks,
): void {
  const sv = I18N_SV.step4.illStudio;
  const sec = document.createElement('section');
  sec.className = 'pv-card pv-panel-section';

  // 1) Rubrik under illustrationen
  const gCap = document.createElement('div');
  gCap.className = 'pv-ill-panel-group';
  const hCap = document.createElement('h4');
  hCap.className = 'pv-ill-panel-heading';
  hCap.textContent = sv.captionHeading;

  const titleWrap = document.createElement('label');
  titleWrap.className = 'pv-ill-field';
  titleWrap.textContent = sv.captionTitleLabel;
  const titleInp = document.createElement('input');
  titleInp.type = 'text';
  titleInp.className = 'pv-input';
  titleInp.setAttribute('data-testid', 'ill-caption-title-input');
  titleInp.value = doc.caption.title;
  titleInp.addEventListener('input', () => {
    const cur = cb.getDoc();
    cb.onLiveChange({ ...cur, caption: { ...cur.caption, title: titleInp.value } });
  });
  titleInp.addEventListener('change', () => {
    const cur = cb.getDoc();
    cb.onCommitChange({ ...cur, caption: { ...cur.caption, title: titleInp.value } }, false);
  });
  titleWrap.appendChild(titleInp);

  const subWrap = document.createElement('label');
  subWrap.className = 'pv-ill-field';
  subWrap.textContent = sv.captionSubtitleLabel;
  const subInp = document.createElement('input');
  subInp.type = 'text';
  subInp.className = 'pv-input';
  subInp.setAttribute('data-testid', 'ill-caption-subtitle-input');
  subInp.value = doc.caption.subtitle;
  subInp.addEventListener('input', () => {
    const cur = cb.getDoc();
    cb.onLiveChange({ ...cur, caption: { ...cur.caption, subtitle: subInp.value } });
  });
  subInp.addEventListener('change', () => {
    const cur = cb.getDoc();
    cb.onCommitChange({ ...cur, caption: { ...cur.caption, subtitle: subInp.value } }, false);
  });
  subWrap.appendChild(subInp);

  gCap.append(
    hCap,
    titleWrap,
    subWrap,
    makeLabeledCheckbox(sv.showScalebarLabel, doc.caption.showScalebar, 'ill-caption-scalebar-check', (v) => {
      const cur = cb.getDoc();
      cb.onCommitChange({ ...cur, caption: { ...cur.caption, showScalebar: v } }, false);
    }),
    makeLabeledCheckbox(sv.showNorthArrowLabel, doc.caption.showNorthArrow, 'ill-caption-north-check', (v) => {
      const cur = cb.getDoc();
      cb.onCommitChange({ ...cur, caption: { ...cur.caption, showNorthArrow: v } }, false);
    }),
    makeLabeledCheckbox(sv.showMiniLegendLabel, doc.caption.showMiniLegend, 'ill-caption-legend-check', (v) => {
      const cur = cb.getDoc();
      cb.onCommitChange({ ...cur, caption: { ...cur.caption, showMiniLegend: v } }, false);
    }),
    makeLabeledCheckbox(
      sv.showNonBindingNoteLabel,
      doc.caption.showNonBindingNote,
      'ill-caption-nonbinding-check',
      (v) => {
        const cur = cb.getDoc();
        cb.onCommitChange({ ...cur, caption: { ...cur.caption, showNonBindingNote: v } }, false);
      },
    ),
  );

  // 2) Sol, skugga & skraffering
  const gShadow = document.createElement('div');
  gShadow.className = 'pv-ill-panel-group';
  const hShadow = document.createElement('h4');
  hShadow.className = 'pv-ill-panel-heading';
  hShadow.textContent = sv.shadowHeading;

  const compassGrid = document.createElement('div');
  compassGrid.className = 'pv-ill-compass-grid';
  for (const [deg, lbl] of [
    [225, 'SV 225°'],
    [180, 'S 180°'],
    [135, 'SÖ 135°'],
    [270, 'V 270°'],
  ] as const) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className =
      Math.round(doc.shadow.azimuthDeg) === deg
        ? 'pv-ill-compass-btn is-active'
        : 'pv-ill-compass-btn';
    btn.setAttribute('data-testid', `ill-shadow-az-${deg}`);
    btn.textContent = lbl;
    btn.addEventListener('click', () => {
      const cur = cb.getDoc();
      cb.onCommitChange({ ...cur, shadow: { ...cur.shadow, azimuthDeg: deg } }, true);
    });
    compassGrid.appendChild(btn);
  }

  gShadow.append(
    hShadow,
    makeLabeledCheckbox(sv.shadowEnabledLabel, doc.shadow.enabled, 'ill-shadow-enabled', (v) => {
      const cur = cb.getDoc();
      cb.onCommitChange({ ...cur, shadow: { ...cur.shadow, enabled: v } }, false);
    }),
    compassGrid,
    makeSliderField(
      sv.shadowAzimuthLabel,
      'ill-shadow-azimuth-range',
      0,
      360,
      5,
      doc.shadow.azimuthDeg,
      (v) => `${Math.round(v)}°`,
      (v) => {
        const cur = cb.getDoc();
        cb.onLiveChange({ ...cur, shadow: { ...cur.shadow, azimuthDeg: v } });
      },
      (v) => {
        const cur = cb.getDoc();
        cb.onCommitChange({ ...cur, shadow: { ...cur.shadow, azimuthDeg: v } }, true);
      },
    ),
    makeSliderField(
      sv.shadowLengthLabel,
      'ill-shadow-length-range',
      0.2,
      1.6,
      0.05,
      doc.shadow.lengthFactor,
      (v) => `${v.toFixed(2)}×`,
      (v) => {
        const cur = cb.getDoc();
        cb.onLiveChange({ ...cur, shadow: { ...cur.shadow, lengthFactor: v } });
      },
      (v) => {
        const cur = cb.getDoc();
        cb.onCommitChange({ ...cur, shadow: { ...cur.shadow, lengthFactor: v } }, false);
      },
    ),
    makeSliderField(
      sv.shadowOpacityLabel,
      'ill-shadow-opacity-range',
      0.05,
      0.6,
      0.02,
      doc.shadow.opacity,
      (v) => `${Math.round(v * 100)}%`,
      (v) => {
        const cur = cb.getDoc();
        cb.onLiveChange({ ...cur, shadow: { ...cur.shadow, opacity: v } });
      },
      (v) => {
        const cur = cb.getDoc();
        cb.onCommitChange({ ...cur, shadow: { ...cur.shadow, opacity: v } }, false);
      },
    ),
    makeLabeledCheckbox(sv.autoHatchLabel, doc.autoSurfaceHatching, 'ill-auto-hatch', (v) => {
      const cur = cb.getDoc();
      cb.onCommitChange({ ...cur, autoSurfaceHatching: v }, false);
    }),
  );

  // 3) Verktyg & markerat objekt
  const gProps = document.createElement('div');
  gProps.className = 'pv-ill-panel-group';
  const hProps = document.createElement('h4');
  hProps.className = 'pv-ill-panel-heading';
  hProps.textContent = sv.toolPropsHeading;
  gProps.appendChild(hProps);

  const selTree =
    selectedItem?.kind === 'tree' ? doc.trees.find((t) => t.id === selectedItem.id) ?? null : null;
  const selArea =
    selectedItem?.kind === 'area' ? doc.areas.find((a) => a.id === selectedItem.id) ?? null : null;
  const selLine =
    selectedItem?.kind === 'line' ? doc.lines.find((l) => l.id === selectedItem.id) ?? null : null;
  const selText =
    selectedItem?.kind === 'text' ? doc.texts.find((t) => t.id === selectedItem.id) ?? null : null;
  const selDetail =
    selectedItem?.kind === 'detail'
      ? doc.details.find((d) => d.id === selectedItem.id) ?? null
      : null;

  if (selectedItem) {
    const badge = document.createElement('div');
    badge.className = 'pv-ill-selection-badge';
    const lbl = document.createElement('span');
    lbl.textContent = `${sv.selectedPrefix}${STUDIO_CATEGORY_LABELS[selectedItem.kind]}`;
    const btns = document.createElement('div');
    btns.className = 'pv-map-toolbar-group';
    const deselBtn = document.createElement('button');
    deselBtn.type = 'button';
    deselBtn.className = 'pv-btn pv-btn-sm';
    deselBtn.textContent = sv.deselectBtn;
    deselBtn.addEventListener('click', () => cb.onDeselect());
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'pv-btn pv-btn-sm';
    delBtn.setAttribute('data-testid', 'ill-delete-selected-btn');
    delBtn.textContent = sv.deleteSelectedBtn;
    delBtn.addEventListener('click', () => cb.onDeleteSelected());
    btns.append(deselBtn, delBtn);
    badge.append(lbl, btns);
    gProps.appendChild(badge);
  }

  const showTreeControls =
    Boolean(selTree) ||
    activeTool === 'tree' ||
    activeTool === 'alley' ||
    activeTool === 'shrub' ||
    (activeTool === 'select' && !selectedItem);
  const showAreaControls =
    Boolean(selArea) || activeTool === 'area' || (activeTool === 'select' && !selectedItem);
  const showLineControls =
    Boolean(selLine) || activeTool === 'line' || activeTool === 'hedge';
  const showTextControls = Boolean(selText) || activeTool === 'text';
  const showDetailControls = Boolean(selDetail) || activeTool === 'detail';

  if (showTreeControls) {
    const curKind = selTree?.kind ?? defaults.treeKind;
    const curRadius = selTree?.radiusM ?? defaults.treeRadiusM;
    gProps.appendChild(
      makeSelectField(
        sv.treeKindLabel,
        'ill-tree-kind-select',
        Object.entries(STUDIO_TREE_KIND_LABELS),
        curKind,
        (val) => {
          const k = val as StudioTreeKind;
          defaults.treeKind = k;
          if (selTree) {
            const cur = cb.getDoc();
            cb.onCommitChange(
              { ...cur, trees: cur.trees.map((t) => (t.id === selTree.id ? { ...t, kind: k } : t)) },
              true,
            );
          }
        },
      ),
    );
    gProps.appendChild(
      makeSliderField(
        sv.treeRadiusLabel,
        'ill-tree-radius-range',
        1.0,
        10.0,
        0.2,
        curRadius,
        (v) => `${v.toFixed(1)} m`,
        (v) => {
          defaults.treeRadiusM = v;
          if (selTree) {
            const cur = cb.getDoc();
            cb.onLiveChange({
              ...cur,
              trees: cur.trees.map((t) => (t.id === selTree.id ? { ...t, radiusM: v } : t)),
            });
          }
        },
        (v) => {
          defaults.treeRadiusM = v;
          if (selTree) {
            const cur = cb.getDoc();
            cb.onCommitChange(
              { ...cur, trees: cur.trees.map((t) => (t.id === selTree.id ? { ...t, radiusM: v } : t)) },
              false,
            );
          }
        },
      ),
    );
    if (activeTool === 'alley') {
      gProps.appendChild(
        makeSliderField(
          sv.alleySpacingLabel,
          'ill-alley-spacing-range',
          3.5,
          24.0,
          0.5,
          defaults.alleySpacingM,
          (v) => `${v.toFixed(1)} m`,
          (v) => {
            defaults.alleySpacingM = v;
          },
          (v) => {
            defaults.alleySpacingM = v;
          },
        ),
      );
    }
  }

  if (showAreaControls) {
    const curMat = selArea?.material ?? defaults.areaMaterial;
    const curHatch = selArea?.hatch ?? defaults.areaHatch;
    const curOpacity = selArea?.opacity ?? defaults.areaOpacity;

    const matLbl = document.createElement('span');
    matLbl.className = 'pv-ill-field';
    matLbl.textContent = sv.areaMaterialLabel;
    const matGrid = document.createElement('div');
    matGrid.className = 'pv-ill-swatch-grid';
    for (const spec of listStudioAreaMaterials()) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className =
        spec.id === curMat ? 'pv-ill-swatch-btn is-active' : 'pv-ill-swatch-btn';
      btn.setAttribute('data-testid', `ill-material-${spec.id}`);
      const chip = document.createElement('span');
      chip.className = 'pv-ill-swatch-chip';
      chip.style.background = spec.fillHex;
      chip.style.borderColor = spec.strokeHex;
      btn.append(chip, document.createTextNode(spec.label));
      btn.addEventListener('click', () => {
        defaults.areaMaterial = spec.id;
        defaults.areaHatch = spec.hatch;
        defaults.areaOpacity = spec.opacity;
        if (selArea) {
          const cur = cb.getDoc();
          cb.onCommitChange(
            {
              ...cur,
              areas: cur.areas.map((a) =>
                a.id === selArea.id
                  ? {
                      ...a,
                      material: spec.id,
                      hatch: spec.hatch,
                      fillHex: spec.fillHex,
                      strokeHex: spec.strokeHex,
                      opacity: spec.opacity,
                      hatchSpacingMm: spec.hatchSpacingMm,
                    }
                  : a,
              ),
            },
            true,
          );
        } else {
          renderStudioInspectorPanel(panelEl, cb.getDoc(), activeTool, selectedItem, defaults, cb);
        }
      });
      matGrid.appendChild(btn);
    }

    gProps.append(
      matLbl,
      matGrid,
      makeSelectField(
        sv.areaHatchLabel,
        'ill-hatch-select',
        Object.entries(STUDIO_HATCH_LABELS),
        curHatch,
        (val) => {
          const h = val as StudioHatchPattern;
          defaults.areaHatch = h;
          if (selArea) {
            const cur = cb.getDoc();
            cb.onCommitChange(
              { ...cur, areas: cur.areas.map((a) => (a.id === selArea.id ? { ...a, hatch: h } : a)) },
              false,
            );
          }
        },
      ),
      makeSliderField(
        sv.areaOpacityLabel,
        'ill-area-opacity-range',
        0.15,
        1.0,
        0.05,
        curOpacity,
        (v) => `${Math.round(v * 100)}%`,
        (v) => {
          defaults.areaOpacity = v;
          if (selArea) {
            const cur = cb.getDoc();
            cb.onLiveChange({
              ...cur,
              areas: cur.areas.map((a) => (a.id === selArea.id ? { ...a, opacity: v } : a)),
            });
          }
        },
        (v) => {
          defaults.areaOpacity = v;
          if (selArea) {
            const cur = cb.getDoc();
            cb.onCommitChange(
              { ...cur, areas: cur.areas.map((a) => (a.id === selArea.id ? { ...a, opacity: v } : a)) },
              false,
            );
          }
        },
      ),
    );
  }

  if (showLineControls) {
    const curLineKind = selLine?.kind ?? (activeTool === 'hedge' ? 'hack' : defaults.lineKind);
    const curLineW = selLine?.widthM ?? defaults.lineWidthM;
    gProps.appendChild(
      makeSelectField(
        sv.lineKindLabel,
        'ill-line-kind-select',
        Object.entries(STUDIO_LINE_KIND_LABELS),
        curLineKind,
        (val) => {
          const k = val as StudioLineKind;
          defaults.lineKind = k;
          if (selLine) {
            const cur = cb.getDoc();
            cb.onCommitChange(
              { ...cur, lines: cur.lines.map((l) => (l.id === selLine.id ? { ...l, kind: k } : l)) },
              false,
            );
          }
        },
      ),
    );
    gProps.appendChild(
      makeSliderField(
        sv.lineWidthLabel,
        'ill-line-width-range',
        0.5,
        6.0,
        0.2,
        curLineW,
        (v) => `${v.toFixed(1)} m`,
        (v) => {
          defaults.lineWidthM = v;
          if (selLine) {
            const cur = cb.getDoc();
            cb.onLiveChange({
              ...cur,
              lines: cur.lines.map((l) => (l.id === selLine.id ? { ...l, widthM: v } : l)),
            });
          }
        },
        (v) => {
          defaults.lineWidthM = v;
          if (selLine) {
            const cur = cb.getDoc();
            cb.onCommitChange(
              { ...cur, lines: cur.lines.map((l) => (l.id === selLine.id ? { ...l, widthM: v } : l)) },
              false,
            );
          }
        },
      ),
    );
  }

  if (showTextControls) {
    const curTextVal = selText?.text ?? defaults.textDefault;
    const curTextStyle = selText?.style ?? defaults.textStyle;
    const curTextSize = selText?.fontSizePt ?? defaults.textSizePt;
    const curTextRot = selText?.rotationDeg ?? defaults.textRotationDeg;

    const txtWrap = document.createElement('label');
    txtWrap.className = 'pv-ill-field';
    txtWrap.textContent = sv.textValueLabel;
    const txtInp = document.createElement('input');
    txtInp.type = 'text';
    txtInp.className = 'pv-input';
    txtInp.setAttribute('data-testid', 'ill-prop-text-input');
    txtInp.value = curTextVal;
    txtInp.addEventListener('input', () => {
      defaults.textDefault = txtInp.value;
      if (selText) {
        const cur = cb.getDoc();
        cb.onLiveChange({
          ...cur,
          texts: cur.texts.map((t) => (t.id === selText.id ? { ...t, text: txtInp.value } : t)),
        });
      }
    });
    txtInp.addEventListener('change', () => {
      defaults.textDefault = txtInp.value;
      if (selText) {
        const cur = cb.getDoc();
        cb.onCommitChange(
          {
            ...cur,
            texts: cur.texts.map((t) => (t.id === selText.id ? { ...t, text: txtInp.value } : t)),
          },
          false,
        );
      }
    });
    txtWrap.appendChild(txtInp);
    gProps.appendChild(txtWrap);

    gProps.appendChild(
      makeSelectField(
        sv.textStyleLabel,
        'ill-text-style-select',
        Object.entries(STUDIO_TEXT_STYLE_LABELS),
        curTextStyle,
        (val) => {
          const st = val as StudioTextStyle;
          defaults.textStyle = st;
          if (selText) {
            const cur = cb.getDoc();
            cb.onCommitChange(
              { ...cur, texts: cur.texts.map((t) => (t.id === selText.id ? { ...t, style: st } : t)) },
              false,
            );
          }
        },
      ),
    );
    gProps.appendChild(
      makeSliderField(
        sv.textSizeLabel,
        'ill-text-size-range',
        5,
        24,
        0.5,
        curTextSize,
        (v) => `${v.toFixed(1)} pt`,
        (v) => {
          defaults.textSizePt = v;
          if (selText) {
            const cur = cb.getDoc();
            cb.onLiveChange({
              ...cur,
              texts: cur.texts.map((t) => (t.id === selText.id ? { ...t, fontSizePt: v } : t)),
            });
          }
        },
        (v) => {
          defaults.textSizePt = v;
          if (selText) {
            const cur = cb.getDoc();
            cb.onCommitChange(
              { ...cur, texts: cur.texts.map((t) => (t.id === selText.id ? { ...t, fontSizePt: v } : t)) },
              false,
            );
          }
        },
      ),
    );
    gProps.appendChild(
      makeSliderField(
        sv.textRotationLabel,
        'ill-text-rotation-range',
        -180,
        180,
        5,
        curTextRot,
        (v) => `${Math.round(v)}°`,
        (v) => {
          defaults.textRotationDeg = v;
          if (selText) {
            const cur = cb.getDoc();
            cb.onLiveChange({
              ...cur,
              texts: cur.texts.map((t) => (t.id === selText.id ? { ...t, rotationDeg: v } : t)),
            });
          }
        },
        (v) => {
          defaults.textRotationDeg = v;
          if (selText) {
            const cur = cb.getDoc();
            cb.onCommitChange(
              { ...cur, texts: cur.texts.map((t) => (t.id === selText.id ? { ...t, rotationDeg: v } : t)) },
              false,
            );
          }
        },
      ),
    );
  }

  if (showDetailControls) {
    const curDetKind = selDetail?.kind ?? defaults.detailKind;
    gProps.appendChild(
      makeSelectField(
        sv.detailKindLabel,
        'ill-detail-kind-select',
        Object.entries(STUDIO_DETAIL_KIND_LABELS),
        curDetKind,
        (val) => {
          const dk = val as StudioDetailKind;
          defaults.detailKind = dk;
          if (selDetail) {
            const cur = cb.getDoc();
            cb.onCommitChange(
              {
                ...cur,
                details: cur.details.map((d) => (d.id === selDetail.id ? { ...d, kind: dk } : d)),
              },
              false,
            );
          }
        },
      ),
    );
  }

  // 4) Lager i illustration
  const gLayers = document.createElement('div');
  gLayers.className = 'pv-ill-panel-group';
  const hLayers = document.createElement('h4');
  hLayers.className = 'pv-ill-panel-heading';
  hLayers.textContent = sv.layersHeading;
  gLayers.append(
    hLayers,
    makeLabeledCheckbox(
      sv.layerAutoBuildings,
      doc.showAutoIllustration,
      'ill-layer-auto-buildings',
      (v) => {
        const cur = cb.getDoc();
        cb.onCommitChange({ ...cur, showAutoIllustration: v }, false);
      },
    ),
    makeLabeledCheckbox(sv.layerAutoTrees, doc.showAutoTrees, 'ill-layer-auto-trees', (v) => {
      const cur = cb.getDoc();
      cb.onCommitChange({ ...cur, showAutoTrees: v }, false);
    }),
    makeLabeledCheckbox(sv.layerPlanBorder, doc.showPlanBorder, 'ill-layer-plan-border', (v) => {
      const cur = cb.getDoc();
      cb.onCommitChange({ ...cur, showPlanBorder: v }, false);
    }),
  );

  // 5) Kompakt stil-teckenförklaring (alltid tillgänglig längst ner)
  const theme = resolveStudioTheme(doc.studioStyleId);
  const swatches = legendSwatches(theme.baseIllustrationStyle.style_id);
  const legDetails = document.createElement('details');
  legDetails.open = doc.layoutMode === 'classic';
  const legSummary = document.createElement('summary');
  legSummary.className = 'pv-ill-panel-heading';
  legSummary.style.cursor = 'pointer';
  legSummary.textContent = `Teckenförklaring (${theme.label})`;
  const legList = document.createElement('div');
  legList.style.marginTop = '6px';
  const items: ReadonlyArray<readonly [string, string]> = [
    ['building_pitched', 'Byggnad, tak och skugga'],
    ['accessory', 'Komplementbyggnad'],
    ['street_curb', 'Gata, trottoar och kantsten'],
    ['plaza', 'Torg / hårdgjord yta'],
    ['courtyard', 'Gård / grönyta'],
    ['park', 'Park / naturmark'],
    ['tree', 'Träd'],
    ['water', 'Vatten'],
    ['entrance', 'Entré'],
  ];
  for (const [key, label] of items) {
    const row = document.createElement('div');
    row.className = 'pv-legend-swatch-row';
    const svg = swatches[key];
    if (svg) {
      const img = document.createElement('img');
      img.className = 'pv-legend-swatch-img';
      img.width = 34;
      img.height = 16;
      img.alt = label;
      img.style.background = theme.paper;
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
      row.appendChild(img);
    }
    const span = document.createElement('span');
    span.textContent = label;
    row.appendChild(span);
    legList.appendChild(row);
  }
  legDetails.append(legSummary, legList);

  sec.append(gCap, gShadow, gProps, gLayers, legDetails);
  panelEl.replaceChildren(sec);
}
