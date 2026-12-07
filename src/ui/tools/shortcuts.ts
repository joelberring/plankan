/**
 * Keyboard shortcut binding for Step 2 (Rita plan).
 * Adapted from O-Tid (`github.com/joelberring/otid @ c6f5ef58f8c4adc9ffede75917c770ccf2454b8a`, MIT):
 * `apps/web/src/components/map-project/use-map-project-shortcuts.ts`.
 *
 * Automatically ignores events when typing inside input, textarea, select, or contenteditable.
 */

import type { DrawController } from './drawController';

export interface ShortcutsCleanup {
  (): void;
}

export function attachCadShortcuts(
  controller: DrawController,
  opts?: {
    readonly isBlocked?: () => boolean;
    readonly onAfterCommand?: () => void;
  },
): ShortcutsCleanup {
  const onKeyDown = (ev: KeyboardEvent): void => {
    if (opts?.isBlocked?.()) return;
    const target = ev.target as HTMLElement | null;
    if (target && target.closest('input, textarea, select, [contenteditable="true"]')) {
      return;
    }

    const handled = controller.handleKey({
      key: ev.key,
      shiftKey: ev.shiftKey,
      ctrlKey: ev.ctrlKey,
      metaKey: ev.metaKey,
      altKey: ev.altKey,
    });

    if (handled) {
      ev.preventDefault();
      opts?.onAfterCommand?.();
    }
  };

  window.addEventListener('keydown', onKeyDown);
  return () => {
    window.removeEventListener('keydown', onKeyDown);
  };
}
