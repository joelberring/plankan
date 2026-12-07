import './ui/styles.css';
import { getArimoFontBytes } from './sheet/textLayout';
import { PlanverktygetApp } from './ui/app';

function registerArimoFonts(): void {
  if (typeof FontFace === 'undefined' || !document.fonts) return;
  const bytes = getArimoFontBytes();
  const specs: ReadonlyArray<readonly [Uint8Array, string, string]> = [
    [bytes.regular, '400', 'normal'],
    [bytes.bold, '700', 'normal'],
    [bytes.italic, '400', 'italic'],
    [bytes.boldItalic, '700', 'italic'],
  ];
  for (const [raw, weight, style] of specs) {
    const copy = new Uint8Array(raw.byteLength);
    copy.set(raw);
    const face = new FontFace('Arimo', copy.buffer, { weight, style });
    document.fonts.add(face);
    void face.load();
  }
}

function bootstrap(): void {
  registerArimoFonts();
  const root = document.getElementById('app');
  if (!root) {
    throw new Error('Kunde inte hitta rot-elementet #app');
  }

  const app = new PlanverktygetApp(root);

  window.addEventListener('error', (ev) => {
    const msg = ev.error instanceof Error ? ev.error.message : ev.message;
    app.showFatalError(msg || 'Okänt fel');
  });

  window.addEventListener('unhandledrejection', (ev) => {
    const msg = ev.reason instanceof Error ? ev.reason.message : String(ev.reason);
    app.showFatalError(msg || 'Ohanterat asynkront fel');
  });
}

bootstrap();
