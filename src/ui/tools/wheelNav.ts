export type WheelNavAction =
  | {
      readonly kind: 'zoom';
      readonly scaleFactor: number;
      readonly isPinch: boolean;
    }
  | {
      readonly kind: 'pan';
      readonly deltaXPx: number;
      readonly deltaYPx: number;
    };

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

/**
 * Classifies wheel/trackpad events into pinch zoom, two-finger trackpad pan,
 * or discrete mouse-wheel proportional zoom.
 */
export function classifyWheelNav(ev: Pick<WheelEvent, 'ctrlKey' | 'deltaMode' | 'deltaX' | 'deltaY'>): WheelNavAction {
  if (ev.ctrlKey) {
    const dy = clamp(ev.deltaY, -100, 100);
    return {
      kind: 'zoom',
      scaleFactor: Math.exp(dy * 0.006),
      isPinch: true,
    };
  }

  if (ev.deltaMode === 0 && (ev.deltaX !== 0 || Math.abs(ev.deltaY) < 40)) {
    return {
      kind: 'pan',
      deltaXPx: ev.deltaX,
      deltaYPx: ev.deltaY,
    };
  }

  const normDeltaY =
    ev.deltaMode === 1
      ? ev.deltaY * 32
      : ev.deltaMode === 2
        ? ev.deltaY * 240
        : ev.deltaY;

  return {
    kind: 'zoom',
    scaleFactor: Math.exp(clamp(normDeltaY, -240, 240) * 0.0014),
    isPinch: false,
  };
}
