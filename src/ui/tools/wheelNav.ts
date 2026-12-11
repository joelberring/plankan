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
 * Which device the wheel events most likely come from. A trackpad gives
 * itself away with a horizontal component (deltaX) during a two-finger drag;
 * a mouse with line/page deltas or large whole-number steps. Until a
 * trackpad has been seen, vertical scrolling zooms, because a plain mouse
 * wheel on macOS and smooth-scrolling mice on Windows also send small pixel
 * deltas and must still zoom.
 */
export type WheelDevice = 'unknown' | 'mouse' | 'trackpad';

let wheelDevice: WheelDevice = 'unknown';

export function getWheelDevice(): WheelDevice {
  return wheelDevice;
}

/** For tests and for a future user setting. */
export function resetWheelDevice(device: WheelDevice = 'unknown'): void {
  wheelDevice = device;
}

const ZOOM_PER_PX = 0.002;

/**
 * Classifies wheel/trackpad events into pinch zoom, two-finger trackpad pan,
 * or proportional wheel zoom.
 */
export function classifyWheelNav(ev: Pick<WheelEvent, 'ctrlKey' | 'deltaMode' | 'deltaX' | 'deltaY'>): WheelNavAction {
  if (ev.ctrlKey) {
    // Pinch on a trackpad (and Ctrl+wheel on a mouse)
    const dy = clamp(ev.deltaY, -100, 100);
    return {
      kind: 'zoom',
      scaleFactor: Math.exp(dy * 0.006),
      isPinch: true,
    };
  }

  if (ev.deltaMode !== 0) {
    wheelDevice = 'mouse';
  } else if (ev.deltaX !== 0) {
    wheelDevice = 'trackpad';
  } else if (Math.abs(ev.deltaY) >= 50 && Number.isInteger(ev.deltaY)) {
    wheelDevice = 'mouse';
  }

  if (ev.deltaMode === 0 && wheelDevice === 'trackpad') {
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
    scaleFactor: Math.exp(clamp(normDeltaY, -240, 240) * ZOOM_PER_PX),
    isPinch: false,
  };
}
