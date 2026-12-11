export type TooltipSide = 'right' | 'left' | 'top' | 'bottom';

export interface TooltipSpec {
  readonly title: string;
  readonly desc?: string;
  readonly kbd?: string;
  readonly side?: TooltipSide;
}

export interface TooltipController {
  readonly hide: () => void;
  readonly destroy: () => void;
}

const VALID_SIDES: ReadonlySet<string> = new Set(['right', 'left', 'top', 'bottom']);

function parseSide(raw: string | undefined): TooltipSide {
  return raw && VALID_SIDES.has(raw) ? (raw as TooltipSide) : 'right';
}

export function setElementTooltip(el: HTMLElement, spec: TooltipSpec): void {
  el.setAttribute('data-tooltip-title', spec.title);
  if (spec.desc && spec.desc.trim() !== '') {
    el.setAttribute('data-tooltip-desc', spec.desc.trim());
  } else {
    el.removeAttribute('data-tooltip-desc');
  }
  if (spec.kbd && spec.kbd.trim() !== '') {
    el.setAttribute('data-tooltip-kbd', spec.kbd.trim());
  } else {
    el.removeAttribute('data-tooltip-kbd');
  }
  el.setAttribute('data-tooltip-side', spec.side ?? 'right');
  el.removeAttribute('title');
}

export function installGlobalTooltip(root: HTMLElement): TooltipController {
  const tipEl = document.createElement('div');
  tipEl.className = 'pv-tooltip';
  tipEl.setAttribute('role', 'tooltip');
  tipEl.setAttribute('data-testid', 'ui-hover-tooltip');
  tipEl.hidden = true;
  document.body.appendChild(tipEl);

  let activeTarget: HTMLElement | null = null;

  const hide = (): void => {
    activeTarget = null;
    if (!tipEl.hidden) {
      tipEl.hidden = true;
    }
  };

  const positionTooltip = (anchor: HTMLElement, side: TooltipSide): void => {
    const rect = anchor.getBoundingClientRect();
    const tipRect = tipEl.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 8;
    const gap = 10;

    let resolvedSide = side;
    if (side === 'right' && rect.right + gap + tipRect.width > vw - margin && rect.left - gap - tipRect.width >= margin) {
      resolvedSide = 'left';
    } else if (
      side === 'left' &&
      rect.left - gap - tipRect.width < margin &&
      rect.right + gap + tipRect.width <= vw - margin
    ) {
      resolvedSide = 'right';
    } else if (
      side === 'bottom' &&
      rect.bottom + gap + tipRect.height > vh - margin &&
      rect.top - gap - tipRect.height >= margin
    ) {
      resolvedSide = 'top';
    } else if (
      side === 'top' &&
      rect.top - gap - tipRect.height < margin &&
      rect.bottom + gap + tipRect.height <= vh - margin
    ) {
      resolvedSide = 'bottom';
    }

    let left: number;
    let top: number;

    if (resolvedSide === 'right') {
      left = rect.right + gap;
      top = rect.top + rect.height * 0.5 - tipRect.height * 0.5;
    } else if (resolvedSide === 'left') {
      left = rect.left - gap - tipRect.width;
      top = rect.top + rect.height * 0.5 - tipRect.height * 0.5;
    } else if (resolvedSide === 'top') {
      left = rect.left + rect.width * 0.5 - tipRect.width * 0.5;
      top = rect.top - gap - tipRect.height;
    } else {
      left = rect.left + rect.width * 0.5 - tipRect.width * 0.5;
      top = rect.bottom + gap;
    }

    const maxLeft = Math.max(margin, vw - tipRect.width - margin);
    const maxTop = Math.max(margin, vh - tipRect.height - margin);
    left = Math.min(maxLeft, Math.max(margin, left));
    top = Math.min(maxTop, Math.max(margin, top));

    tipEl.style.left = `${Math.round(left)}px`;
    tipEl.style.top = `${Math.round(top)}px`;
  };

  const showForTarget = (target: HTMLElement): void => {
    const title = target.getAttribute('data-tooltip-title');
    if (!title) {
      hide();
      return;
    }
    const desc = target.getAttribute('data-tooltip-desc');
    const kbd = target.getAttribute('data-tooltip-kbd');
    const side = parseSide(target.getAttribute('data-tooltip-side') ?? undefined);

    const head = document.createElement('div');
    head.className = 'pv-tooltip-head';
    const titleEl = document.createElement('strong');
    titleEl.textContent = title;
    head.appendChild(titleEl);
    if (kbd) {
      const kbdEl = document.createElement('kbd');
      kbdEl.className = 'pv-tooltip-kbd';
      kbdEl.textContent = kbd;
      head.appendChild(kbdEl);
    }

    if (desc) {
      const descEl = document.createElement('div');
      descEl.className = 'pv-tooltip-desc';
      descEl.textContent = desc;
      tipEl.replaceChildren(head, descEl);
    } else {
      tipEl.replaceChildren(head);
    }

    activeTarget = target;
    tipEl.hidden = false;
    positionTooltip(target, side);
  };

  // Som vanliga verktygstips: efter ett klick visas tipset inte igen för
  // samma knapp förrän musen har lämnat den, även om knappen ritas om.
  let suppressedKey: string | null = null;
  const keyOf = (el: HTMLElement): string =>
    el.getAttribute('data-testid') ?? el.getAttribute('data-tooltip-title') ?? '';

  const handleMouseOver = (ev: MouseEvent): void => {
    const hit = ev.target instanceof Element ? ev.target.closest<HTMLElement>('[data-tooltip-title]') : null;
    if (!hit) {
      hide();
      return;
    }
    if (suppressedKey !== null && keyOf(hit) === suppressedKey) return;
    if (hit !== activeTarget || tipEl.hidden) {
      showForTarget(hit);
    }
  };

  const handleMouseOut = (ev: MouseEvent): void => {
    if (!activeTarget) return;
    const next =
      ev.relatedTarget instanceof Element
        ? ev.relatedTarget.closest<HTMLElement>('[data-tooltip-title]')
        : null;
    if (!next) {
      hide();
    }
  };

  const handleFocusIn = (ev: FocusEvent): void => {
    const hit = ev.target instanceof Element ? ev.target.closest<HTMLElement>('[data-tooltip-title]') : null;
    // Bara vid tangentbordsfokus: ett musklick ska inte ta fram tipset igen
    // direkt efter att pointerdown har dolt det.
    let keyboardFocus = true;
    try {
      keyboardFocus = (ev.target as Element).matches(':focus-visible');
    } catch {
      keyboardFocus = true;
    }
    if (hit && keyboardFocus) {
      showForTarget(hit);
    }
  };

  const handleFocusOut = (ev: FocusEvent): void => {
    if (!activeTarget) return;
    const next =
      ev.relatedTarget instanceof Element
        ? ev.relatedTarget.closest<HTMLElement>('[data-tooltip-title]')
        : null;
    if (!next) {
      hide();
    }
  };

  let downX = 0;
  let downY = 0;
  const handlePointerDown = (ev: PointerEvent): void => {
    const hit = ev.target instanceof Element ? ev.target.closest<HTMLElement>('[data-tooltip-title]') : null;
    suppressedKey = hit ? keyOf(hit) : null;
    downX = ev.clientX;
    downY = ev.clientY;
    hide();
  };

  // Omritning efter klicket ger syntetiska mouseover utan att musen rört sig;
  // häv spärren först när musen faktiskt har flyttats bort från knappen.
  const handlePointerMove = (ev: PointerEvent): void => {
    if (suppressedKey === null) return;
    if (Math.hypot(ev.clientX - downX, ev.clientY - downY) < 4) return;
    const hit = ev.target instanceof Element ? ev.target.closest<HTMLElement>('[data-tooltip-title]') : null;
    if (!hit || keyOf(hit) !== suppressedKey) suppressedKey = null;
  };

  const handleScrollOrResize = (): void => {
    hide();
  };

  const handleBlur = (): void => {
    hide();
  };

  const handleKeyDown = (ev: KeyboardEvent): void => {
    if (ev.key === 'Escape') {
      hide();
    }
  };

  root.addEventListener('mouseover', handleMouseOver);
  root.addEventListener('mouseout', handleMouseOut);
  root.addEventListener('focusin', handleFocusIn);
  root.addEventListener('focusout', handleFocusOut);
  root.addEventListener('pointerdown', handlePointerDown);
  root.addEventListener('pointermove', handlePointerMove);
  window.addEventListener('scroll', handleScrollOrResize, true);
  window.addEventListener('resize', handleScrollOrResize);
  window.addEventListener('blur', handleBlur);
  window.addEventListener('keydown', handleKeyDown);

  return {
    hide,
    destroy: (): void => {
      hide();
      root.removeEventListener('mouseover', handleMouseOver);
      root.removeEventListener('mouseout', handleMouseOut);
      root.removeEventListener('focusin', handleFocusIn);
      root.removeEventListener('focusout', handleFocusOut);
      root.removeEventListener('pointerdown', handlePointerDown);
      root.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('scroll', handleScrollOrResize, true);
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('keydown', handleKeyDown);
      tipEl.remove();
    },
  };
}
