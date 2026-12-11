/**
 * Nordisk Arkitektstudio — Alternativ 2 CSS stylesheet for Samrådsvy HTML.
 */

export const SAMRADSVY_CSS = `    :root {
      --bg-paper: #F8F9FA;
      --bg-sheet-backdrop: #EEF0F2;
      --bg-surface-solid: #FFFFFF;
      --bg-muted: #F1F3F5;
      --glass-bg: rgba(255, 255, 255, 0.88);
      --glass-bg-strong: rgba(255, 255, 255, 0.94);
      --glass-border: 1px solid rgba(20, 24, 26, 0.09);
      --glass-shadow: 0 6px 24px rgba(18, 24, 30, 0.06), 0 1px 3px rgba(18, 24, 30, 0.04);
      --text-primary: #181A1C;
      --text-secondary: #525C65;
      --text-inverse: #FFFFFF;
      --accent-slate: #1F2933;
      --accent-slate-hover: #111827;
      --accent-sage-bg: #DCE6DF;
      --accent-sage-fg: #2E6B55;
      --accent-sage-border: #6B8E78;
      --status-ok-bg: #DCE6DF;
      --status-ok-fg: #21533F;
      --status-warn-bg: #FFFBEB;
      --status-warn-fg: #92400E;
      --status-warn-border: #F59E0B;
      --radius-card: 12px;
      --radius-control: 8px;
      --radius-pill: 9999px;
      --pk-font-display: 'Newsreader', Georgia, 'Times New Roman', serif;
      --pk-font-sans: 'Public Sans', 'Arimo', system-ui, -apple-system, 'Segoe UI', sans-serif;
      --pk-font-mono: 'IBM Plex Mono', ui-monospace, Consolas, monospace;
    }
    *, *::before, *::after {
      box-sizing: border-box;
    }
    body {
      margin: 0;
      background: var(--bg-sheet-backdrop);
      color: var(--text-primary);
      font-family: var(--pk-font-sans);
      font-size: 14px;
      line-height: 1.5;
    }
    button:focus-visible, input:focus-visible, select:focus-visible {
      outline: 2px solid var(--accent-slate);
      outline-offset: 2px;
    }
    .sv-topbar {
      background: var(--glass-bg-strong);
      backdrop-filter: blur(18px) saturate(135%);
      -webkit-backdrop-filter: blur(18px) saturate(135%);
      color: var(--text-primary);
      padding: 14px 24px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      border-top: 3px solid var(--accent-slate);
      border-bottom: var(--glass-border);
      box-shadow: var(--glass-shadow);
    }
    .sv-brand {
      font-family: var(--pk-font-display);
      font-size: 22px;
      font-weight: 600;
      margin: 0;
      letter-spacing: -0.01em;
      color: var(--text-primary);
    }
    .sv-meta {
      font-size: 13px;
      color: var(--text-secondary);
    }
    .sv-notice-bar {
      background: var(--status-warn-bg);
      color: var(--status-warn-fg);
      padding: 8px 24px;
      font-size: 12px;
      font-weight: 700;
      letter-spacing: 0.04em;
      border-bottom: var(--glass-border);
      border-left: 4px solid var(--status-warn-border);
    }
    .sv-nav {
      margin: 16px auto 0 auto;
      padding: 5px;
      width: fit-content;
      max-width: calc(100% - 32px);
      background: var(--glass-bg);
      backdrop-filter: blur(18px) saturate(135%);
      -webkit-backdrop-filter: blur(18px) saturate(135%);
      border: var(--glass-border);
      border-radius: var(--radius-pill);
      box-shadow: var(--glass-shadow);
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: 4px;
    }
    .sv-tab {
      background: transparent;
      color: var(--text-secondary);
      border: 1px solid transparent;
      border-radius: var(--radius-pill);
      padding: 8px 16px;
      font-family: var(--pk-font-sans);
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    }
    .sv-tab:hover {
      background: var(--bg-muted);
      color: var(--text-primary);
    }
    .sv-tab.active {
      background: var(--accent-sage-bg);
      color: var(--accent-sage-fg);
      border: 1px solid var(--accent-sage-border);
    }
    .sv-main {
      padding: 18px 24px 28px 24px;
      max-width: 1440px;
      margin: 0 auto;
    }
    .sv-panel[hidden] {
      display: none;
    }
    .sv-kpi-strip {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
      gap: 12px;
      margin-bottom: 18px;
    }
    .sv-kpi {
      background: var(--glass-bg);
      backdrop-filter: blur(18px) saturate(135%);
      -webkit-backdrop-filter: blur(18px) saturate(135%);
      border: var(--glass-border);
      border-radius: var(--radius-card);
      box-shadow: var(--glass-shadow);
      padding: 12px 16px;
    }
    .sv-kpi-label {
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--text-secondary);
    }
    .sv-kpi-val {
      font-family: var(--pk-font-mono);
      font-size: 18px;
      font-weight: 700;
      margin-top: 3px;
      color: var(--text-primary);
    }
    .sv-grid-map {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 360px;
      gap: 18px;
      align-items: start;
    }
    @media (max-width: 960px) {
      .sv-grid-map {
        grid-template-columns: 1fr;
      }
      .sv-nav {
        border-radius: var(--radius-card);
      }
    }
    .sv-toolbar {
      background: var(--glass-bg);
      backdrop-filter: blur(18px) saturate(135%);
      -webkit-backdrop-filter: blur(18px) saturate(135%);
      border: var(--glass-border);
      border-radius: var(--radius-card);
      box-shadow: var(--glass-shadow);
      padding: 10px 14px;
      margin-bottom: 12px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }
    .sv-toolbar input[type="range"] {
      accent-color: var(--accent-sage-fg);
      cursor: pointer;
    }
    .sv-btn {
      background: var(--bg-surface-solid);
      color: var(--text-primary);
      border: var(--glass-border);
      border-radius: var(--radius-control);
      padding: 7px 12px;
      font-family: var(--pk-font-sans);
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    }
    .sv-btn:hover {
      background: var(--bg-muted);
      border-color: rgba(20, 24, 26, 0.18);
    }
    .sv-btn-primary,
    .sv-btn-active {
      background: var(--accent-slate);
      color: var(--text-inverse);
      border-color: var(--accent-slate);
    }
    .sv-btn-primary:hover,
    .sv-btn-active:hover {
      background: var(--accent-slate-hover);
      border-color: var(--accent-slate-hover);
    }
    .sv-map-stage {
      background: var(--bg-paper);
      border: var(--glass-border);
      border-radius: var(--radius-card);
      box-shadow: var(--glass-shadow);
      position: relative;
      height: 560px;
      overflow: hidden;
      cursor: crosshair;
    }
    .sv-map-stage svg {
      width: 100%;
      height: 100%;
      display: block;
      user-select: none;
    }
    .sv-side {
      background: var(--glass-bg);
      backdrop-filter: blur(18px) saturate(135%);
      -webkit-backdrop-filter: blur(18px) saturate(135%);
      border: var(--glass-border);
      border-radius: var(--radius-card);
      box-shadow: var(--glass-shadow);
      padding: 18px;
    }
    .sv-sec-head {
      font-size: 12px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--text-primary);
      margin: 0 0 12px 0;
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .sv-sec-head::before {
      content: '';
      display: inline-block;
      width: 8px;
      height: 8px;
      border-radius: var(--radius-pill);
      background: var(--accent-sage-fg);
      flex-shrink: 0;
    }
    .sv-card {
      background: var(--bg-paper);
      border: var(--glass-border);
      border-radius: var(--radius-control);
      padding: 12px;
      margin-bottom: 10px;
      color: var(--text-primary);
    }
    .sv-card-oliv {
      background: var(--accent-sage-bg);
      border: 1px solid var(--accent-sage-border);
      color: var(--text-primary);
    }
    .sv-card-tegel {
      border: var(--glass-border);
    }
    .sv-slider-wrap {
      display: flex;
      align-items: center;
      gap: 8px;
      flex: 1 1 260px;
    }
    .sv-slider-wrap input[type="range"] {
      flex: 1;
      accent-color: var(--accent-sage-fg);
      cursor: pointer;
    }
    .sv-pill {
      display: inline-block;
      background: var(--accent-slate);
      color: var(--text-inverse);
      font-family: var(--pk-font-mono);
      font-size: 12px;
      font-weight: 700;
      padding: 2px 9px;
      border-radius: var(--radius-pill);
      margin-right: 6px;
    }
    .sv-illu-badge {
      position: absolute;
      top: 12px;
      right: 12px;
      background: var(--accent-sage-bg);
      color: var(--accent-sage-fg);
      border: 1px solid var(--accent-sage-border);
      border-radius: var(--radius-pill);
      box-shadow: var(--glass-shadow);
      padding: 5px 12px;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.04em;
      pointer-events: none;
    }
    .sv-divider-line {
      position: absolute;
      top: 0;
      bottom: 0;
      width: 2px;
      background: var(--accent-sage-fg);
      box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.75);
      pointer-events: none;
    }
    table.sv-table {
      width: 100%;
      border-collapse: separate;
      border-spacing: 0;
      background: var(--bg-surface-solid);
      border: var(--glass-border);
      border-radius: var(--radius-card);
      overflow: hidden;
      margin-bottom: 18px;
    }
    table.sv-table th {
      background: var(--accent-slate);
      color: var(--text-inverse);
      text-align: left;
      padding: 10px 14px;
      font-size: 12px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    table.sv-table td {
      padding: 9px 14px;
      vertical-align: top;
      border-bottom: 1px solid rgba(20, 24, 26, 0.06);
    }
    table.sv-table tbody tr:last-child td {
      border-bottom: 0;
    }
    table.sv-table tbody tr:nth-child(even) {
      background: var(--bg-paper);
    }
    .mono {
      font-family: var(--pk-font-mono);
    }
    .sv-surface {
      background: var(--glass-bg);
      backdrop-filter: blur(18px) saturate(135%);
      -webkit-backdrop-filter: blur(18px) saturate(135%);
      border: var(--glass-border);
      border-radius: var(--radius-card);
      box-shadow: var(--glass-shadow);
      padding: 20px;
      margin-bottom: 18px;
    }
    .sv-sun-grid-wrap {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(360px, 1fr));
      gap: 18px;
    }
    .sv-footer {
      background: var(--glass-bg-strong);
      color: var(--text-secondary);
      border-top: var(--glass-border);
      padding: 14px 24px;
      font-size: 12px;
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      gap: 10px;
      margin-top: 28px;
    }`;
