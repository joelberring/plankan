/**
 * Left vertical CAD tool rail using `lucide` SVG icon paths and shortcut key badges.
 * Adapted from O-Tid (`github.com/joelberring/otid @ c6f5ef58f8c4adc9ffede75917c770ccf2454b8a`, MIT):
 * `apps/web/src/components/map-project/map-project-tool-rail.tsx`.
 */

import {
  Combine,
  createElement,
  GitFork,
  Hexagon,
  Import,
  Layers,
  MapPin,
  MinusCircle,
  MousePointer2,
  Move,
  Move3d,
  MoveHorizontal,
  PaintBucket,
  PenTool,
  Pipette,
  PlusCircle,
  Radius,
  RectangleHorizontal,
  Ruler,
  Scissors,
  Slash,
  Spline,
  Split,
  Square,
  Trash2,
  TriangleRight,
  Type,
} from 'lucide';
import { CAD_TOOL_LABELS_SV, type CadTool } from './drawController';
import { setElementTooltip } from '../tooltip';

export interface RailToolItem {
  readonly id: CadTool;
  readonly label: string;
  readonly keyHint?: string;
  readonly help: string;
  readonly groupStart?: string;
  readonly iconNode: Parameters<typeof createElement>[0];
}

export const CAD_RAIL_TOOLS: readonly RailToolItem[] = [
  {
    id: 'select',
    label: CAD_TOOL_LABELS_SV.select,
    keyHint: 'Q',
    help: 'Markera yta, linje, hörn eller punkt (Ctrl+klick redigerar punkt)',
    groupStart: 'Välj',
    iconNode: MousePointer2,
  },
  {
    id: 'pipette',
    label: CAD_TOOL_LABELS_SV.pipette,
    keyHint: 'I',
    help: 'Hämta användning och bestämmelser från ett ritat objekt',
    iconNode: Pipette,
  },
  {
    id: 'planomradesgrans',
    label: CAD_TOOL_LABELS_SV.planomradesgrans,
    help: 'Rita yttre plangräns (Planområdesgräns)',
    groupStart: 'Gränser',
    iconNode: Hexagon,
  },
  {
    id: 'anvandningsgrans',
    label: CAD_TOOL_LABELS_SV.anvandningsgrans,
    keyHint: 'W',
    help: 'Rita användningsgräns för t.ex. B, C, GATA, PARK',
    iconNode: Square,
  },
  {
    id: 'egenskapsgrans',
    label: CAD_TOOL_LABELS_SV.egenskapsgrans,
    help: 'Rita egenskapsgräns (t.ex. prickmark, korsmark, höjd)',
    iconNode: PenTool,
  },
  {
    id: 'sekundar_egenskapsgrans',
    label: CAD_TOOL_LABELS_SV.sekundar_egenskapsgrans,
    help: 'Rita sekundär egenskapsgräns (+-kryss)',
    iconNode: GitFork,
  },
  {
    id: 'egenskapslinje',
    label: CAD_TOOL_LABELS_SV.egenskapslinje,
    keyHint: 'E',
    help: 'Rita egenskapslinje (t.ex. utfartsförbud, stängsel, fasadliv)',
    iconNode: Slash,
  },
  {
    id: 'egenskapspunkt',
    label: CAD_TOOL_LABELS_SV.egenskapspunkt,
    help: 'Sätt punktbestämmelse (t.ex. markhöjd i RH 2000)',
    iconNode: MapPin,
  },
  {
    id: 'arc_3pt',
    label: CAD_TOOL_LABELS_SV.arc_3pt,
    help: 'Rita 3-punktsbåge eller cirkel (pilhöjd <= 0,005 m med bevarad bågmetadata)',
    iconNode: Spline,
  },
  {
    id: 'pick_cad',
    label: CAD_TOOL_LABELS_SV.pick_cad,
    help: 'Hämta linje eller yta direkt från grundkarta / CAD-underlag (t.ex. från A) till plankartan',
    iconNode: Import,
  },
  {
    id: 'magic_fill',
    label: CAD_TOOL_LABELS_SV.magic_fill,
    help: 'Klicka inuti sluten yta mellan gränslinjer för magisk fyllning',
    groupStart: 'Ytor',
    iconNode: PaintBucket,
  },
  {
    id: 'split_area',
    label: CAD_TOOL_LABELS_SV.split_area,
    help: 'Dela befintlig yta med en ny gränslinje',
    iconNode: Scissors,
  },
  {
    id: 'fill_over',
    label: CAD_TOOL_LABELS_SV.fill_over,
    help: 'Rita ny yta som klipper bort överlapp från befintliga ytor',
    iconNode: Layers,
  },
  {
    id: 'merge_areas',
    label: CAD_TOOL_LABELS_SV.merge_areas,
    help: 'Slå ihop två angränsande användnings- eller egenskapsytor och ta bort delad gräns',
    iconNode: Combine,
  },
  {
    id: 'rect_3click',
    label: CAD_TOOL_LABELS_SV.rect_3click,
    help: 'Rita rätvinklig rektangel med 3 klick (baslinje + bredd)',
    iconNode: RectangleHorizontal,
  },
  {
    id: 'move_vertex',
    label: CAD_TOOL_LABELS_SV.move_vertex,
    help: 'Dra ett delat hörn eller en punkt — grannytor följer med utan glipa',
    groupStart: 'Ändra',
    iconNode: Move,
  },
  {
    id: 'add_vertex',
    label: CAD_TOOL_LABELS_SV.add_vertex,
    keyHint: 'A',
    help: 'Lägg till ny brytpunkt på en befintlig linje',
    iconNode: PlusCircle,
  },
  {
    id: 'remove_vertex',
    label: CAD_TOOL_LABELS_SV.remove_vertex,
    keyHint: 'S',
    help: 'Ta bort brytpunkt från linje eller yta',
    iconNode: MinusCircle,
  },
  {
    id: 'parallel_offset',
    label: CAD_TOOL_LABELS_SV.parallel_offset,
    help: 'Parallellförskjut vald linje med exakt avstånd (m)',
    iconNode: MoveHorizontal,
  },
  {
    id: 'trim_extend',
    label: CAD_TOOL_LABELS_SV.trim_extend,
    help: 'Trimma eller förläng linjeände till närmaste mållinje',
    iconNode: Split,
  },
  {
    id: 'fillet',
    label: CAD_TOOL_LABELS_SV.fillet,
    help: 'Hörnkoppla (R=0 m) eller avrunda hörn (R>0 m, pilhöjd <= 0,005 m) mellan två kanter',
    iconNode: Radius,
  },
  {
    id: 'chamfer',
    label: CAD_TOOL_LABELS_SV.chamfer,
    help: 'Fasa av hörn mellan två kanter med exakt avstånd D (m)',
    iconNode: TriangleRight,
  },
  {
    id: 'split_edge',
    label: CAD_TOOL_LABELS_SV.split_edge,
    help: 'Dela en kantlinje i en punkt',
    iconNode: Scissors,
  },
  {
    id: 'transform',
    label: CAD_TOOL_LABELS_SV.transform,
    help: 'Flytta, kopiera (även Alt-dra), rotera eller spegla markerad geometri',
    iconNode: Move3d,
  },
  {
    id: 'move_label',
    label: CAD_TOOL_LABELS_SV.move_label,
    help: 'Dra textetiketter (t.ex. B, GATA, h₁) till ny position — dubbelklicka för att återställa',
    iconNode: Type,
  },
  {
    id: 'measure',
    label: CAD_TOOL_LABELS_SV.measure,
    keyHint: 'M',
    help: 'Mät sträcka, total längd, bäring och sluten area (m²) utan att ändra planen',
    groupStart: 'Mät',
    iconNode: Ruler,
  },
  {
    id: 'delete',
    label: CAD_TOOL_LABELS_SV.delete,
    keyHint: 'Del',
    help: 'Ta bort klickat objekt',
    iconNode: Trash2,
  },
];

export function renderToolRail(
  container: HTMLElement,
  activeTool: CadTool,
  onSelectTool: (tool: CadTool) => void,
): void {
  container.replaceChildren();
  const list = document.createElement('div');
  list.className = 'pv-cad-rail';
  list.setAttribute('role', 'toolbar');
  list.setAttribute('aria-label', 'Ritverktyg');
  list.setAttribute('aria-orientation', 'vertical');
  list.setAttribute('data-testid', 'cad-tool-rail');

  for (const item of CAD_RAIL_TOOLS) {
    if (item.groupStart) {
      const heading = document.createElement('div');
      heading.className = 'pv-rail-group-heading';
      heading.setAttribute('role', 'presentation');
      heading.textContent = item.groupStart;
      list.appendChild(heading);
    }

    const tooltipLabel = item.keyHint ? `${item.label} (${item.keyHint})` : item.label;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = item.id === activeTool ? 'pv-rail-tool is-active' : 'pv-rail-tool';
    btn.setAttribute('aria-label', item.label);
    btn.setAttribute('aria-pressed', String(item.id === activeTool));
    btn.setAttribute('data-testid', `tool-${item.id}`);
    btn.setAttribute('data-tooltip', tooltipLabel);
    setElementTooltip(btn, {
      title: item.label,
      kbd: item.keyHint,
      desc: item.help,
      side: 'right',
    });

    const svg = createElement(item.iconNode);
    svg.setAttribute('width', '16');
    svg.setAttribute('height', '16');
    svg.setAttribute('aria-hidden', 'true');
    btn.appendChild(svg);

    if (item.keyHint) {
      const kbd = document.createElement('kbd');
      kbd.className = 'pv-rail-kbd';
      kbd.setAttribute('aria-hidden', 'true');
      kbd.textContent = item.keyHint;
      btn.appendChild(kbd);
    }

    btn.addEventListener('click', () => {
      onSelectTool(item.id);
    });
    list.appendChild(btn);
  }

  container.appendChild(list);
}
