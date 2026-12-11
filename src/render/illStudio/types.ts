import type { MapRenderInput } from '../mapView';

export interface StudioInteractiveOverlay {
  readonly selectedItem?: { readonly kind: string; readonly id: string } | null;
  readonly hoverItem?: { readonly kind: string; readonly id: string } | null;
  readonly previewPoints?: readonly (readonly [number, number])[];
  readonly previewKind?: string;
  readonly previewRadiusM?: number;
}

export type StudioMapRenderData = Pick<
  MapRenderInput,
  'planLayers' | 'grundkartaLayers' | 'profileId'
> & {
  readonly showGrid?: boolean;
  readonly showGrundkartaLabels?: boolean;
  readonly rotationByUuid?: Readonly<Record<string, number>>;
};
