import {
  buildSheetModel,
  type PlanProject,
  type SheetDisplayOptions,
  type SheetLayoutConfig,
  type SheetModel,
  type TextMeasurer,
} from '../engine';
import { createFontkitTextMeasurer } from './textLayout';

export {
  buildSheetModel,
  type CoordCrossLabel,
  type SheetLayoutConfig,
  type SheetModel,
  type TextMeasurer,
} from '../engine';

export function createSbkSheetModel(
  project: PlanProject,
  config: SheetLayoutConfig,
  displayOptions: SheetDisplayOptions = {},
  hasIllustrationsplan = false,
  measurer: TextMeasurer = createFontkitTextMeasurer(),
): SheetModel {
  return buildSheetModel(project, hasIllustrationsplan, config, displayOptions, measurer);
}
