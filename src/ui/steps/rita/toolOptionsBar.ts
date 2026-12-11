import {
  formatera,
  type BoundaryRole,
} from '../../../engine';
import { legendItemDisplayTitle } from '../../legend/planLegend';
import {
  formatSymbolTypLabelSv,
  type ArcSubMode,
  type TransformSubMode,
} from '../../tools/drawController';
import { parseSvFloat, type RitaMutableState, type Step2Callbacks, type Step2State } from './types';

export interface ToolOptionsBarHandle {
  readonly element: HTMLDivElement;
  readonly sync: () => void;
  readonly resetKey: () => void;
}

export function createToolOptionsBar(
  state: Step2State,
  callbacks: Step2Callbacks,
  mutable: RitaMutableState,
  targetSelect: HTMLSelectElement,
  onScheduleDraw: () => void,
): ToolOptionsBarHandle {
  const { controller } = state;
  const toolOptionsBar = document.createElement('div');
  toolOptionsBar.className = 'pv-cad-tool-options';
  toolOptionsBar.setAttribute('data-testid', 'cad-tool-options-bar');
  toolOptionsBar.hidden = true;

  let lastToolOptionsKey = '';

  const sync = (): void => {
    const tool = controller.getTool();
    const selItems = controller.getSelectedItems();
    const singleSel = selItems.length === 1 ? selItems[0] : null;
    const selEdge = singleSel?.kind === 'edge' ? controller.graph.edges.get(singleSel.id) : null;
    const selPoint = singleSel?.kind === 'point' ? controller.graph.points.get(singleSel.id) : null;
    const isSelectedIllText = Boolean(
      selPoint &&
        selPoint.layer === 'illustration_punkt' &&
        String(selPoint.properties['typ'] ?? '').toLowerCase() === 'illustration_text',
    );
    const isSelectedAdminEdge = Boolean(
      selEdge && selEdge.roles.includes('administrativ_grans'),
    );
    const stackedEdgeProvs =
      selEdge && selEdge.roles.includes('egenskapslinje')
        ? controller.graph.getEdgeLineProvisions(selEdge.id)
        : [];

    const edgeStackSig = stackedEdgeProvs
      .map((pr) => `${String(pr['beteckning'] ?? '')}:${String(pr['symbol_typ'] ?? '')}:${String(pr['katalog_uuid'] ?? '')}`)
      .join('|');
    const showStandaloneTarget =
      !controller.getActiveLegendMeta() &&
      (tool === 'magic_fill' || tool === 'rect_3click' || tool === 'fill_over');
    const key =
      tool === 'transform'
        ? `transform:${controller.getTransformMode()}:${controller.isTransformMirrorKeepCopy()}`
        : tool === 'arc_3pt'
          ? `arc:${controller.getArcMode()}:${controller.getArcTargetRole()}`
          : tool === 'pick_cad'
            ? `pick_cad:${controller.getPickCadTargetRole()}:${controller.getLastPickedCadLayer() ?? ''}:${controller.hasVisibleCadFeatures()}`
            : tool === 'administrativ_grans' || (tool === 'select' && isSelectedAdminEdge)
              ? `admin_line:${tool}:${selEdge?.id ?? 'default'}:${String(selEdge?.properties['katalog_uuid'] ?? controller.getDefaultAdminLineProps()['katalog_uuid'] ?? '')}:${String(selEdge?.properties['anteckning'] ?? controller.getDefaultAdminLineProps()['anteckning'] ?? '')}`
              : tool === 'illustration_text' || (tool === 'select' && isSelectedIllText)
                ? `ill_text:${tool}:${selPoint?.id ?? 'default'}:${selPoint ? String(selPoint.properties['label'] ?? '') : controller.getIllustrationTextConfig().text}:${selPoint ? String(selPoint.properties['font_size_pt'] ?? '') : controller.getIllustrationTextConfig().fontSizePt}:${selPoint ? String(selPoint.properties['rotation_deg'] ?? '') : controller.getIllustrationTextConfig().rotationDeg}`
                : tool === 'select' && stackedEdgeProvs.length > 0 && selEdge
                  ? `edge_stack:${selEdge.id}:${stackedEdgeProvs.length}:${edgeStackSig}`
                  : showStandaloneTarget
                    ? `target:${tool}`
                    : tool;
    if (key === lastToolOptionsKey) return;
    lastToolOptionsKey = key;

    toolOptionsBar.replaceChildren();
    if (tool === 'administrativ_grans' || (tool === 'select' && isSelectedAdminEdge)) {
      toolOptionsBar.hidden = false;
      const adminLegendItems = (state.planLegend ?? []).filter(
        (i) => i.targetLayer === 'administrativ_bestammelse',
      );
      const curProps = isSelectedAdminEdge && selEdge
        ? selEdge.properties
        : controller.getDefaultAdminLineProps();
      const applyAdminPatch = (patch: Record<string, string | number | null>): void => {
        if (isSelectedAdminEdge && selEdge) {
          controller.setEdgeAdminProps(selEdge.id, patch);
        } else {
          controller.setDefaultAdminLineProps({ ...controller.getDefaultAdminLineProps(), ...patch });
        }
      };

      const linkLbl = document.createElement('span');
      linkLbl.className = 'pv-num-lbl';
      linkLbl.textContent = 'Koppla admin-rad:';
      const linkSel = document.createElement('select');
      linkSel.className = 'pv-select pv-select-sm';
      linkSel.setAttribute('data-testid', 'cad-admin-link-select');
      const noneOpt = document.createElement('option');
      noneOpt.value = '';
      noneOpt.textContent = 'Fri anteckning / ingen';
      linkSel.appendChild(noneOpt);
      for (const item of adminLegendItems) {
        const opt = document.createElement('option');
        opt.value = item.id;
        opt.textContent = legendItemDisplayTitle(item) || item.formulering.slice(0, 32);
        if (
          String(curProps['katalog_uuid'] ?? '') === item.katalogUuid &&
          String(curProps['formulering'] ?? '') === item.formulering
        ) {
          opt.selected = true;
        }
        linkSel.appendChild(opt);
      }
      linkSel.addEventListener('change', () => {
        const picked = adminLegendItems.find((i) => i.id === linkSel.value);
        if (picked) {
          applyAdminPatch({
            katalog_uuid: picked.katalogUuid,
            bestammelsekod: picked.bestammelsekod,
            beteckning: picked.beteckning,
            formulering: picked.formulering,
            kategori: picked.kategori,
          });
        } else {
          applyAdminPatch({
            katalog_uuid: null,
            bestammelsekod: null,
            beteckning: null,
            formulering: null,
            kategori: null,
          });
        }
      });

      const noteLbl = document.createElement('label');
      noteLbl.className = 'pv-num-lbl';
      noteLbl.textContent = 'Anteckning:';
      const noteInp = document.createElement('input');
      noteInp.type = 'text';
      noteInp.className = 'pv-input pv-input-sm';
      noteInp.placeholder = 't.ex. Genomförandetid 5 år';
      noteInp.value = String(curProps['anteckning'] ?? '');
      noteInp.setAttribute('data-testid', 'cad-admin-note-input');
      noteInp.addEventListener('change', () => {
        applyAdminPatch({ anteckning: noteInp.value.trim() || null });
      });
      toolOptionsBar.append(linkLbl, linkSel, noteLbl, noteInp);
      return;
    }

    if (tool === 'illustration_text' || (tool === 'select' && isSelectedIllText)) {
      toolOptionsBar.hidden = false;
      const curText =
        isSelectedIllText && selPoint
          ? String(selPoint.properties['label'] ?? '')
          : controller.getIllustrationTextConfig().text;
      const curSize =
        isSelectedIllText && selPoint
          ? Number(selPoint.properties['font_size_pt'] ?? selPoint.properties['radius_m'] ?? 11)
          : controller.getIllustrationTextConfig().fontSizePt;
      const curRot =
        isSelectedIllText && selPoint
          ? Number(selPoint.properties['rotation_deg'] ?? 0)
          : controller.getIllustrationTextConfig().rotationDeg;

      const txtLbl = document.createElement('label');
      txtLbl.className = 'pv-num-lbl';
      txtLbl.textContent = 'Text:';
      const txtInp = document.createElement('input');
      txtInp.type = 'text';
      txtInp.className = 'pv-input pv-input-sm';
      txtInp.value = curText;
      txtInp.setAttribute('data-testid', 'cad-ill-text-input');
      txtInp.addEventListener('change', () => {
        if (isSelectedIllText && selPoint) {
          controller.updateIllustrationTextPoint(selPoint.id, { text: txtInp.value });
        } else {
          controller.setIllustrationTextConfig({ text: txtInp.value });
        }
      });

      const szLbl = document.createElement('label');
      szLbl.className = 'pv-num-lbl';
      szLbl.textContent = 'Storlek (pt):';
      const szSel = document.createElement('select');
      szSel.className = 'pv-select pv-select-sm';
      szSel.setAttribute('data-testid', 'cad-ill-text-size');
      for (const ptSz of [8, 10, 11, 14, 18, 24]) {
        const opt = document.createElement('option');
        opt.value = String(ptSz);
        opt.textContent = `${ptSz} pt`;
        if (Math.round(curSize) === ptSz) opt.selected = true;
        szSel.appendChild(opt);
      }
      szSel.addEventListener('change', () => {
        const nextSz = Number(szSel.value) || 11;
        if (isSelectedIllText && selPoint) {
          controller.updateIllustrationTextPoint(selPoint.id, { fontSizePt: nextSz });
        } else {
          controller.setIllustrationTextConfig({ fontSizePt: nextSz });
        }
      });

      const rotLbl = document.createElement('label');
      rotLbl.className = 'pv-num-lbl';
      rotLbl.textContent = 'Rotation (°):';
      const rotInp = document.createElement('input');
      rotInp.type = 'text';
      rotInp.className = 'pv-num-input pv-num-input-sm';
      rotInp.value = formatera(curRot, 0);
      rotInp.setAttribute('data-testid', 'cad-ill-text-rot');
      rotInp.addEventListener('change', () => {
        const v = parseSvFloat(rotInp.value);
        if (v !== null) {
          if (isSelectedIllText && selPoint) {
            controller.updateIllustrationTextPoint(selPoint.id, { rotationDeg: v });
          } else {
            controller.setIllustrationTextConfig({ rotationDeg: v });
          }
        }
      });

      toolOptionsBar.append(txtLbl, txtInp, szLbl, szSel, rotLbl, rotInp);
      return;
    }

    if (tool === 'select' && stackedEdgeProvs.length > 0 && selEdge) {
      toolOptionsBar.hidden = false;
      const lbl = document.createElement('span');
      lbl.className = 'pv-num-lbl';
      lbl.textContent = `Egenskapslinjer (${stackedEdgeProvs.length}):`;
      toolOptionsBar.appendChild(lbl);
      stackedEdgeProvs.forEach((pr, idx) => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'pv-btn pv-btn-sm';
        chip.setAttribute('data-testid', `cad-edge-stack-rm-${idx}`);
        const tag =
          String(pr['beteckning'] ?? '').trim() ||
          formatSymbolTypLabelSv(String(pr['symbol_typ'] ?? '')) ||
          'Bestämmelse';
        chip.textContent = `${tag} ×`;
        chip.title = `Ta bort ${tag} från denna kant`;
        chip.addEventListener('click', () => {
          controller.removeEdgeLineProvisionAt(selEdge.id, idx);
        });
        toolOptionsBar.appendChild(chip);
      });
      return;
    }
    if (showStandaloneTarget) {
      toolOptionsBar.hidden = false;
      const lbl = document.createElement('span');
      lbl.className = 'pv-num-lbl';
      lbl.textContent = 'Mållager:';
      targetSelect.className = 'pv-select pv-select-sm';
      targetSelect.hidden = false;
      toolOptionsBar.append(lbl, targetSelect);
      return;
    }
    if (tool === 'pick_cad') {
      toolOptionsBar.hidden = false;
      const roleLbl = document.createElement('span');
      roleLbl.className = 'pv-num-lbl';
      roleLbl.textContent = 'Hämta CAD-objekt som:';
      const roleSel = document.createElement('select');
      roleSel.className = 'pv-select pv-select-sm';
      roleSel.setAttribute('data-testid', 'cad-pick-target-select');
      for (const [val, txt] of [
        ['planomradesgrans', 'Plangräns / Planområde'],
        ['anvandningsgrans', 'Användningsgräns'],
        ['egenskapsgrans', 'Egenskapsgräns'],
        ['sekundar_egenskapsgrans', 'Sekundär egenskapsgräns (+)'],
        ['administrativ_grans', 'Administrativ gräns (— ·· —)'],
        ['egenskapslinje', 'Egenskapslinje'],
      ] as const) {
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = txt;
        if (val === controller.getPickCadTargetRole()) opt.selected = true;
        roleSel.appendChild(opt);
      }
      roleSel.addEventListener('change', () => {
        controller.setPickCadTargetRole(roleSel.value as BoundaryRole);
      });
      toolOptionsBar.append(roleLbl, roleSel);

      const lastLayer = controller.getLastPickedCadLayer();
      if (lastLayer) {
        const layerBtn = document.createElement('button');
        layerBtn.type = 'button';
        layerBtn.className = 'pv-btn pv-btn-sm';
        layerBtn.setAttribute('data-testid', 'cad-import-layer-btn');
        layerBtn.textContent = `Hämta hela lagret «${lastLayer}»`;
        layerBtn.addEventListener('click', () => {
          controller.importCadLayer(lastLayer);
        });
        toolOptionsBar.appendChild(layerBtn);
      }
      if (!controller.hasVisibleCadFeatures() && callbacks.onAddCadUnderlay) {
        const addBtn = document.createElement('button');
        addBtn.type = 'button';
        addBtn.className = 'pv-btn pv-btn-sm pv-btn-primary';
        addBtn.textContent = '+ Lägg till CAD-underlag (DWG/DXF)';
        addBtn.addEventListener('click', () => {
          void callbacks.onAddCadUnderlay?.();
        });
        toolOptionsBar.appendChild(addBtn);
      }
      return;
    }

    if (tool === 'fillet') {
      toolOptionsBar.hidden = false;
      const lbl = document.createElement('label');
      lbl.className = 'pv-num-lbl';
      lbl.textContent = 'Avrundningsradie R (m):';
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.className = 'pv-num-input pv-num-input-sm';
      inp.value = formatera(controller.getFilletRadiusM(), 1);
      inp.setAttribute('data-testid', 'cad-fillet-radius-input');
      inp.addEventListener('change', () => {
        const v = parseSvFloat(inp.value);
        if (v !== null && v >= 0) controller.setFilletRadiusM(v);
      });
      toolOptionsBar.append(lbl, inp);
      for (const preset of [0, 2, 4, 6]) {
        const pb = document.createElement('button');
        pb.type = 'button';
        pb.className = 'pv-btn pv-btn-sm';
        pb.textContent = preset === 0 ? '0 m (Skarp)' : `${preset} m`;
        pb.addEventListener('click', () => {
          controller.setFilletRadiusM(preset);
          inp.value = formatera(preset, 1);
        });
        toolOptionsBar.appendChild(pb);
      }
      return;
    }

    if (tool === 'chamfer') {
      toolOptionsBar.hidden = false;
      const lbl = document.createElement('label');
      lbl.className = 'pv-num-lbl';
      lbl.textContent = 'Avfasning D (m):';
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.className = 'pv-num-input pv-num-input-sm';
      inp.value = formatera(controller.getChamferDistanceM(), 1);
      inp.setAttribute('data-testid', 'cad-chamfer-dist-input');
      inp.addEventListener('change', () => {
        const v = parseSvFloat(inp.value);
        if (v !== null && v > 0) controller.setChamferDistanceM(v);
      });
      toolOptionsBar.append(lbl, inp);
      for (const preset of [1, 2, 4]) {
        const pb = document.createElement('button');
        pb.type = 'button';
        pb.className = 'pv-btn pv-btn-sm';
        pb.textContent = `${preset} m`;
        pb.addEventListener('click', () => {
          controller.setChamferDistanceM(preset);
          inp.value = formatera(preset, 1);
        });
        toolOptionsBar.appendChild(pb);
      }
      return;
    }

    if (tool === 'parallel_offset') {
      toolOptionsBar.hidden = false;
      const lbl = document.createElement('label');
      lbl.className = 'pv-num-lbl';
      lbl.textContent = 'Förskjutning (m):';
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.className = 'pv-num-input pv-num-input-sm';
      inp.value = formatera(controller.getParallelDistanceM(), 2);
      inp.setAttribute('data-testid', 'cad-offset-dist-input');
      inp.addEventListener('change', () => {
        const v = parseSvFloat(inp.value);
        if (v !== null && v > 0) controller.setParallelDistanceM(v);
      });
      toolOptionsBar.append(lbl, inp);
      return;
    }

    if (tool === 'move_label') {
      toolOptionsBar.hidden = false;
      const lbl = document.createElement('span');
      lbl.className = 'pv-num-lbl';
      const customCount = Object.keys(mutable.localLabelPositions).length;
      lbl.textContent =
        customCount > 0
          ? `${customCount} flyttad${customCount === 1 ? ' text' : 'e texter'} — dra text för att flytta, dubbelklicka för att återställa`
          : 'Dra valfri beteckning (B, GATA, h₁) på kartan för att flytta den manuellt.';
      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'pv-btn pv-btn-sm';
      resetBtn.setAttribute('data-testid', 'reset-label-positions-btn');
      resetBtn.textContent = 'Återställ alla texter';
      resetBtn.disabled = customCount === 0;
      resetBtn.addEventListener('click', () => {
        mutable.localLabelPositions = {};
        callbacks.onLabelPositionsChanged?.({});
        lastToolOptionsKey = '';
        sync();
        onScheduleDraw();
      });
      toolOptionsBar.append(lbl, resetBtn);
      return;
    }

    if (tool === 'arc_3pt') {
      toolOptionsBar.hidden = false;
      const modeLbl = document.createElement('span');
      modeLbl.className = 'pv-num-lbl';
      modeLbl.textContent = 'Form:';
      const modeSel = document.createElement('select');
      modeSel.className = 'pv-select pv-select-sm';
      modeSel.setAttribute('data-testid', 'cad-arc-mode-select');
      for (const [val, txt] of [
        ['arc', '3-punktsbåge'],
        ['circle', 'Cirkel (centrum + radie)'],
      ] as const) {
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = txt;
        if (val === controller.getArcMode()) opt.selected = true;
        modeSel.appendChild(opt);
      }
      modeSel.addEventListener('change', () => {
        controller.setArcMode(modeSel.value as ArcSubMode);
      });

      const roleLbl = document.createElement('span');
      roleLbl.className = 'pv-num-lbl';
      roleLbl.textContent = 'Gränstyp:';
      const roleSel = document.createElement('select');
      roleSel.className = 'pv-select pv-select-sm';
      roleSel.setAttribute('data-testid', 'cad-arc-role-select');
      for (const [val, txt] of [
        ['anvandningsgrans', 'Användningsgräns'],
        ['planomradesgrans', 'Plangräns'],
        ['egenskapsgrans', 'Egenskapsgräns'],
        ['sekundar_egenskapsgrans', 'Sekundär egenskapsgräns (+)'],
        ['administrativ_grans', 'Administrativ gräns (— ·· —)'],
        ['egenskapslinje', 'Egenskapslinje'],
      ] as const) {
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = txt;
        if (val === controller.getArcTargetRole()) opt.selected = true;
        roleSel.appendChild(opt);
      }
      roleSel.addEventListener('change', () => {
        controller.setArcTargetRole(roleSel.value as BoundaryRole);
      });
      toolOptionsBar.append(modeLbl, modeSel, roleLbl, roleSel);
      return;
    }

    if (tool === 'transform') {
      toolOptionsBar.hidden = false;
      const modes: ReadonlyArray<readonly [TransformSubMode, string]> = [
        ['move', 'Flytta'],
        ['copy', 'Kopiera'],
        ['rotate', 'Rotera'],
        ['mirror', 'Spegla'],
      ];
      for (const [m, label] of modes) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className =
          controller.getTransformMode() === m ? 'pv-btn pv-btn-sm is-toggled' : 'pv-btn pv-btn-sm';
        b.textContent = label;
        b.setAttribute('data-testid', `cad-transform-mode-${m}`);
        b.addEventListener('click', () => {
          controller.setTransformMode(m);
        });
        toolOptionsBar.appendChild(b);
      }
      if (controller.getTransformMode() === 'rotate') {
        const angLbl = document.createElement('label');
        angLbl.className = 'pv-num-lbl';
        angLbl.textContent = 'Vinkel (°):';
        const angInp = document.createElement('input');
        angInp.type = 'text';
        angInp.className = 'pv-num-input pv-num-input-sm';
        angInp.value = formatera(controller.getTransformAngleDeg(), 1);
        angInp.setAttribute('data-testid', 'cad-transform-angle-input');
        angInp.addEventListener('change', () => {
          const v = parseSvFloat(angInp.value);
          if (v !== null) controller.setTransformAngleDeg(v);
        });
        toolOptionsBar.append(angLbl, angInp);
      } else if (controller.getTransformMode() === 'mirror') {
        const keepLbl = document.createElement('label');
        keepLbl.className = 'pv-osnap-item';
        const keepCb = document.createElement('input');
        keepCb.type = 'checkbox';
        keepCb.checked = controller.isTransformMirrorKeepCopy();
        keepCb.setAttribute('data-testid', 'cad-transform-mirror-copy');
        keepCb.addEventListener('change', () => {
          controller.setTransformMirrorKeepCopy(keepCb.checked);
        });
        keepLbl.append(keepCb, document.createTextNode('Behåll original'));
        toolOptionsBar.appendChild(keepLbl);
      }
      return;
    }

    toolOptionsBar.hidden = true;
  };

  return {
    element: toolOptionsBar,
    sync,
    resetKey: () => {
      lastToolOptionsKey = '';
    },
  };
}
