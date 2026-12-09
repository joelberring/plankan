import type { BoundaryRole } from '../../engine';
import { attachCollapsibleHeading } from './collapsible';

/*
 * Källa: github.com/joelberring/floden @ 4c4778ebe97e4e0052ade31077d1f537d281d73a (GPL-3.0),
 * webb/src/karta/lager.ts och webb/src/karta/lagerpanel.ts (anpassad för Planverktygets grundkarta).
 */

export interface GrundkartaLayerState {
  readonly tableName: string;
  readonly sourceDxfLayer?: string;
  readonly sourceFileName?: string;
  readonly isCadUnderlay?: boolean;
  readonly colorOverride?: string;
  readonly label: string;
  readonly featureCount: number;
  visible: boolean;
  opacity: number;
}

export type PlanLayerToggleKey =
  | 'planomrade'
  | 'anvandningsomrade'
  | 'egenskapsomrade'
  | 'egenskapslinje'
  | 'egenskapspunkt'
  | 'unbound_boundaries'
  | 'plan_labels';

export type PlanLayerVisibility = Record<PlanLayerToggleKey, boolean>;

export function createDefaultPlanLayerVisibility(): PlanLayerVisibility {
  return {
    planomrade: true,
    anvandningsomrade: true,
    egenskapsomrade: true,
    egenskapslinje: true,
    egenskapspunkt: true,
    unbound_boundaries: true,
    plan_labels: true,
  };
}

export interface PlanLayerCounts {
  readonly planomrade: number;
  readonly anvandningsomrade: number;
  readonly egenskapsomrade: number;
  readonly egenskapslinje: number;
  readonly egenskapspunkt: number;
  readonly unbound_boundaries: number;
}

interface PlanLayerSpec {
  readonly key: PlanLayerToggleKey;
  readonly label: string;
  readonly swatchClass: string;
  readonly countKey?: keyof PlanLayerCounts;
}

const PLAN_LAYER_SPECS: readonly PlanLayerSpec[] = [
  {
    key: 'planomrade',
    label: 'Plangräns / Planområde',
    swatchClass: 'pv-swatch-planomrade',
    countKey: 'planomrade',
  },
  {
    key: 'anvandningsomrade',
    label: 'Användningsområden',
    swatchClass: 'pv-swatch-anvandning',
    countKey: 'anvandningsomrade',
  },
  {
    key: 'egenskapsomrade',
    label: 'Egenskapsområden',
    swatchClass: 'pv-swatch-egenskap',
    countKey: 'egenskapsomrade',
  },
  {
    key: 'egenskapslinje',
    label: 'Egenskapslinjer',
    swatchClass: 'pv-swatch-linje',
    countKey: 'egenskapslinje',
  },
  {
    key: 'egenskapspunkt',
    label: 'Egenskapspunkter',
    swatchClass: 'pv-swatch-punkt',
    countKey: 'egenskapspunkt',
  },
  {
    key: 'unbound_boundaries',
    label: 'Ritade gränslinjer',
    swatchClass: 'pv-swatch-grans',
    countKey: 'unbound_boundaries',
  },
  {
    key: 'plan_labels',
    label: 'Beteckningar / Etiketter',
    swatchClass: 'pv-swatch-label',
  },
];

export function renderPlanLayerPanel(
  container: HTMLElement,
  visibility: PlanLayerVisibility,
  counts: PlanLayerCounts,
  onChange: () => void,
  options?: { readonly collapsedSections?: Set<string>; readonly sectionId?: string },
): void {
  container.replaceChildren();

  const headerRow = document.createElement('div');
  headerRow.className = 'pv-layer-header-row';

  const heading = document.createElement('h3');
  heading.className = 'pv-card-title';
  heading.textContent = 'Planlager (Detaljplan)';

  const quickActions = document.createElement('div');
  quickActions.className = 'pv-osnap-quick';

  const allOnBtn = document.createElement('button');
  allOnBtn.type = 'button';
  allOnBtn.className = 'pv-btn pv-btn-sm';
  allOnBtn.setAttribute('data-testid', 'plan-layers-all-on');
  allOnBtn.textContent = 'Alla på';
  allOnBtn.addEventListener('click', () => {
    for (const s of PLAN_LAYER_SPECS) visibility[s.key] = true;
    onChange();
  });

  const allOffBtn = document.createElement('button');
  allOffBtn.type = 'button';
  allOffBtn.className = 'pv-btn pv-btn-sm';
  allOffBtn.setAttribute('data-testid', 'plan-layers-all-off');
  allOffBtn.textContent = 'Alla av';
  allOffBtn.addEventListener('click', () => {
    for (const s of PLAN_LAYER_SPECS) visibility[s.key] = false;
    onChange();
  });

  quickActions.append(allOnBtn, allOffBtn);
  headerRow.append(heading, quickActions);
  container.appendChild(headerRow);

  const body = document.createElement('div');
  body.className = 'pv-card-body';

  const list = document.createElement('ul');
  list.className = 'pv-layer-list';
  list.setAttribute('data-testid', 'plan-layer-toggle-list');

  for (const spec of PLAN_LAYER_SPECS) {
    const li = document.createElement('li');
    li.className = 'pv-layer-row pv-plan-layer-row';
    li.setAttribute('data-plan-layer', spec.key);

    const row = document.createElement('label');
    row.className = 'pv-plan-layer-label';

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = visibility[spec.key];
    cb.setAttribute('data-testid', `plan-layer-toggle-${spec.key}`);
    cb.addEventListener('change', () => {
      visibility[spec.key] = cb.checked;
      onChange();
    });

    const swatch = document.createElement('span');
    swatch.className = `pv-plan-swatch ${spec.swatchClass}`;
    swatch.setAttribute('aria-hidden', 'true');
    if (spec.key === 'plan_labels') swatch.textContent = 'B';

    const nameSpan = document.createElement('span');
    nameSpan.className = 'pv-layer-name';
    nameSpan.textContent = spec.label;

    row.append(cb, swatch, nameSpan);

    if (spec.countKey) {
      const countBadge = document.createElement('span');
      countBadge.className = 'pv-layer-count';
      countBadge.setAttribute('data-testid', `plan-layer-count-${spec.key}`);
      countBadge.textContent = String(counts[spec.countKey]);
      row.appendChild(countBadge);
    }

    li.appendChild(row);
    list.appendChild(li);
  }

  body.appendChild(list);
  attachCollapsibleHeading(
    heading,
    body,
    options?.sectionId ?? 'step2:planlayers',
    options?.collapsedSections,
    container,
  );
  container.appendChild(body);
}

const GROUP_LABELS: ReadonlyArray<{
  id: string;
  title: string;
  match: (tableName: string) => boolean;
}> = [
  {
    id: 'fastighet',
    title: 'Fastigheter och gränser',
    match: (n) => n.includes('fastighet') || n.includes('kvarter') || n.includes('grans'),
  },
  {
    id: 'byggnad',
    title: 'Byggnader och anläggningar',
    match: (n) => n.includes('byggnad') || n.includes('mur') || n.includes('staket'),
  },
  {
    id: 'trafik',
    title: 'Trafik och gator',
    match: (n) => n.includes('vag') || n.includes('gata') || n.includes('jarnvag'),
  },
  {
    id: 'terrang',
    title: 'Höjd och natur',
    match: (n) => n.includes('hojd') || n.includes('kurv') || n.includes('trad') || n.includes('vatten'),
  },
  {
    id: 'ovrigt',
    title: 'Övrigt',
    match: () => true,
  },
];

function grundkartaLayerAttr(layer: GrundkartaLayerState): string {
  const prefix = layer.sourceFileName ? `${layer.sourceFileName}:` : '';
  return layer.sourceDxfLayer !== undefined
    ? `${prefix}${layer.tableName}:${layer.sourceDxfLayer}`
    : `${prefix}${layer.tableName}`;
}

function grundkartaDomId(layer: GrundkartaLayerState, index: number): string {
  const fileSlug = layer.sourceFileName
    ? `${layer.sourceFileName.replace(/[^a-zA-Z0-9_-]+/g, '_')}-`
    : '';
  if (layer.sourceDxfLayer === undefined) return `${fileSlug}${layer.tableName}-${index}`;
  const slug = layer.sourceDxfLayer.replace(/[^a-zA-Z0-9_-]+/g, '_') || 'namnlos';
  return `${fileSlug}${layer.tableName}-${index}-${slug}`;
}

export interface GrundkartaPanelOptions {
  readonly collapsedSections?: Set<string>;
  readonly sectionId?: string;
  readonly onRemoveUnderlay?: (sourceFileName: string) => void;
  readonly importTargetRole?: BoundaryRole;
  readonly onImportTargetRoleChanged?: (role: BoundaryRole) => void;
  readonly onImportLayerToPlan?: (layer: GrundkartaLayerState, targetRole: BoundaryRole) => void;
}

const gkFilterQueryBySection = new Map<string, string>();

export function renderGrundkartaLayerPanel(
  container: HTMLElement,
  layers: GrundkartaLayerState[],
  collapsedGroups: Set<string>,
  onChange: () => void,
  options?: GrundkartaPanelOptions,
): void {
  container.replaceChildren();
  const secKey = options?.sectionId ?? 'gk';
  let filterQuery = gkFilterQueryBySection.get(secKey) ?? '';
  if (layers.length <= 6 && filterQuery) {
    filterQuery = '';
    gkFilterQueryBySection.delete(secKey);
  }

  const headerRow = document.createElement('div');
  headerRow.className = 'pv-layer-header-row';

  const heading = document.createElement('h3');
  heading.className = 'pv-card-title';
  const hasUnderlay = layers.some((l) => l.isCadUnderlay);
  heading.textContent = hasUnderlay ? 'Grundkarta & CAD-underlag' : 'Grundkarta — lager';

  const quickActions = document.createElement('div');
  quickActions.className = 'pv-osnap-quick';

  const allOnBtn = document.createElement('button');
  allOnBtn.type = 'button';
  allOnBtn.className = 'pv-btn pv-btn-sm';
  allOnBtn.textContent = 'Alla på';
  allOnBtn.addEventListener('click', () => {
    for (const l of layers) l.visible = true;
    onChange();
  });

  const allOffBtn = document.createElement('button');
  allOffBtn.type = 'button';
  allOffBtn.className = 'pv-btn pv-btn-sm';
  allOffBtn.textContent = 'Alla av';
  allOffBtn.addEventListener('click', () => {
    for (const l of layers) l.visible = false;
    onChange();
  });

  quickActions.append(allOnBtn, allOffBtn);
  headerRow.append(heading, quickActions);
  container.appendChild(headerRow);

  const body = document.createElement('div');
  body.className = 'pv-card-body';
  attachCollapsibleHeading(
    heading,
    body,
    secKey,
    options?.collapsedSections,
    container,
  );

  if (layers.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'pv-muted';
    empty.textContent = 'Ingen grundkarta öppnad ännu.';
    body.appendChild(empty);
    container.appendChild(body);
    return;
  }

  let selectedImportRole: BoundaryRole = options?.importTargetRole ?? 'egenskapsgrans';

  if (options?.onImportLayerToPlan) {
    const importRoleRow = document.createElement('div');
    importRoleRow.className = 'pv-layer-import-role-row';
    const roleLbl = document.createElement('label');
    roleLbl.className = 'pv-muted';
    roleLbl.htmlFor = `gk-import-role-${secKey}`;
    roleLbl.textContent = 'Hämta lager som:';
    const roleSel = document.createElement('select');
    roleSel.id = `gk-import-role-${secKey}`;
    roleSel.className = 'pv-select pv-select-sm';
    roleSel.setAttribute('data-testid', 'gk-import-role-select');
    for (const [val, txt] of [
      ['egenskapsgrans', 'Egenskapsgräns'],
      ['anvandningsgrans', 'Användningsgräns'],
      ['planomradesgrans', 'Plangräns / Planområde'],
      ['egenskapslinje', 'Egenskapslinje'],
    ] as const) {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = txt;
      if (val === selectedImportRole) opt.selected = true;
      roleSel.appendChild(opt);
    }
    roleSel.addEventListener('change', () => {
      selectedImportRole = roleSel.value as BoundaryRole;
      options.onImportTargetRoleChanged?.(selectedImportRole);
    });
    importRoleRow.append(roleLbl, roleSel);
    body.appendChild(importRoleRow);
  }

  // Search filter for large multi-layer Stockholm DWGs
  if (layers.length > 6) {
    const filterInp = document.createElement('input');
    filterInp.type = 'text';
    filterInp.className = 'pv-input pv-layer-filter-input';
    filterInp.placeholder = `Filtrera ${layers.length} CAD-lager…`;
    filterInp.value = filterQuery;
    filterInp.setAttribute('data-testid', 'gk-layer-filter-input');
    filterInp.addEventListener('input', () => {
      filterQuery = filterInp.value;
      gkFilterQueryBySection.set(secKey, filterQuery);
      renderGroups();
    });
    body.appendChild(filterInp);
  }

  const groupsWrap = document.createElement('div');
  body.appendChild(groupsWrap);

  const renderGroups = (): void => {
    groupsWrap.replaceChildren();
    const q = filterQuery.trim().toLowerCase();
    const matchingLayers = q
      ? layers.filter(
          (l) =>
            l.label.toLowerCase().includes(q) ||
            (l.sourceDxfLayer ?? '').toLowerCase().includes(q) ||
            (l.sourceFileName ?? '').toLowerCase().includes(q),
        )
      : layers;

    if (matchingLayers.length === 0) {
      const noMatch = document.createElement('p');
      noMatch.className = 'pv-muted';
      noMatch.textContent = 'Inga lager matchar filtret.';
      groupsWrap.appendChild(noMatch);
      return;
    }

    const groupsToRender: Array<{
      readonly id: string;
      readonly title: string;
      readonly items: GrundkartaLayerState[];
      readonly underlayFile?: string;
    }> = [];

    // 1. CAD-underlag (e.g. A-ritningar) grouped per imported filename on top
    const underlayByFile = new Map<string, GrundkartaLayerState[]>();
    const baseLayers: GrundkartaLayerState[] = [];
    for (const l of matchingLayers) {
      if (l.isCadUnderlay && l.sourceFileName) {
        const arr = underlayByFile.get(l.sourceFileName) ?? [];
        arr.push(l);
        underlayByFile.set(l.sourceFileName, arr);
      } else {
        baseLayers.push(l);
      }
    }
    for (const [fileName, items] of underlayByFile.entries()) {
      groupsToRender.push({
        id: `underlay:${fileName}`,
        title: `CAD-underlag: ${fileName}`,
        items,
        underlayFile: fileName,
      });
    }

    // 2. Standard Grundkarta groups
    const assigned = new Set<GrundkartaLayerState>();
    for (const grp of GROUP_LABELS) {
      const items = baseLayers.filter((l) => {
        if (assigned.has(l)) return false;
        if (grp.match(l.tableName)) {
          assigned.add(l);
          return true;
        }
        return false;
      });
      if (items.length > 0) {
        groupsToRender.push({ id: grp.id, title: grp.title, items });
      }
    }

    let layerDomIdx = 0;
    for (const grp of groupsToRender) {
      const section = document.createElement('div');
      section.className = grp.underlayFile ? 'pv-layer-group pv-layer-group-underlay' : 'pv-layer-group';
      section.setAttribute('data-group', grp.id);

      const isCollapsed = !q && collapsedGroups.has(grp.id);
      const grpHead = document.createElement('div');
      grpHead.className = 'pv-layer-group-head';

      const grpCb = document.createElement('input');
      grpCb.type = 'checkbox';
      const visCount = grp.items.filter((i) => i.visible).length;
      grpCb.checked = visCount > 0;
      grpCb.indeterminate = visCount > 0 && visCount < grp.items.length;
      grpCb.title = `Visa/dölj alla i ${grp.title}`;
      grpCb.setAttribute('aria-label', `Visa/dölj alla i ${grp.title}`);
      grpCb.addEventListener('change', () => {
        for (const it of grp.items) it.visible = grpCb.checked;
        onChange();
      });

      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'pv-layer-group-btn';
      toggleBtn.setAttribute('aria-expanded', String(!isCollapsed));
      toggleBtn.textContent = `${isCollapsed ? '+' : '−'} ${grp.title} (${grp.items.length})`;
      toggleBtn.addEventListener('click', () => {
        if (collapsedGroups.has(grp.id)) collapsedGroups.delete(grp.id);
        else collapsedGroups.add(grp.id);
        renderGroups();
      });

      grpHead.append(grpCb, toggleBtn);
      if (grp.underlayFile && options?.onRemoveUnderlay) {
        const rmBtn = document.createElement('button');
        rmBtn.type = 'button';
        rmBtn.className = 'pv-btn pv-btn-sm pv-layer-group-rm';
        rmBtn.textContent = '×';
        rmBtn.title = `Ta bort CAD-underlag ${grp.underlayFile}`;
        const fname = grp.underlayFile;
        rmBtn.addEventListener('click', () => options.onRemoveUnderlay?.(fname));
        grpHead.appendChild(rmBtn);
      }
      section.appendChild(grpHead);

      if (!isCollapsed) {
        const list = document.createElement('ul');
        list.className = 'pv-layer-list';
        for (const layer of grp.items) {
          const domKey = grundkartaDomId(layer, layerDomIdx);
          layerDomIdx += 1;

          const li = document.createElement('li');
          li.className = 'pv-layer-row';
          li.setAttribute('data-gk-layer', grundkartaLayerAttr(layer));

          const topRow = document.createElement('div');
          topRow.className = 'pv-layer-top';

          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.id = `gk-${domKey}`;
          cb.checked = layer.visible;
          cb.addEventListener('change', () => {
            layer.visible = cb.checked;
            onChange();
          });

          const lbl = document.createElement('label');
          lbl.htmlFor = cb.id;
          lbl.className = 'pv-layer-name';
          lbl.textContent = `${layer.label} (${layer.featureCount})`;

          topRow.append(cb, lbl);

          if (options?.onImportLayerToPlan && layer.featureCount > 0) {
            const impBtn = document.createElement('button');
            impBtn.type = 'button';
            impBtn.className = 'pv-btn pv-btn-sm pv-layer-import-btn';
            impBtn.textContent = 'Hämta';
            impBtn.title = `Hämta geometri från lagret «${layer.label}» till plankartan`;
            impBtn.addEventListener('click', () =>
              options.onImportLayerToPlan?.(layer, selectedImportRole),
            );
            topRow.appendChild(impBtn);
          }

          const opRow = document.createElement('div');
          opRow.className = 'pv-layer-opacity';

          const opLbl = document.createElement('label');
          opLbl.htmlFor = `gk-op-${domKey}`;
          opLbl.className = 'pv-muted pv-layer-opacity-lbl';
          opLbl.textContent = 'Täckning';

          const slider = document.createElement('input');
          slider.type = 'range';
          slider.id = `gk-op-${domKey}`;
          slider.min = '0';
          slider.max = '100';
          slider.value = String(Math.round(layer.opacity * 100));
          slider.setAttribute('aria-label', `Täckning för ${layer.label}`);
          slider.addEventListener('input', () => {
            layer.opacity = Number(slider.value) / 100;
            onChange();
          });

          opRow.append(opLbl, slider);
          li.append(topRow, opRow);
          list.appendChild(li);
        }
        section.appendChild(list);
      }

      groupsWrap.appendChild(section);
    }
  };

  renderGroups();
  container.appendChild(body);
}
