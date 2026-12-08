import {
  ArrowRight,
  Award,
  Check,
  createElement,
  HelpCircle,
  RotateCcw,
  Timer,
  Trophy,
  X,
} from 'lucide';
import {
  buildLeaderboardRows,
  computeTaraRecordMs,
  formatChallengeTime,
  formatDeltaSeconds,
  getBestHumanTimeMs,
  getTaraGhostStatus,
  TARA_MILESTONES,
  type TaraLeaderboardEntry,
  type TaraProgressState,
  type TaraTargetStep,
} from './taraChallenge';

function makeIcon(iconNode: Parameters<typeof createElement>[0], size = 15): SVGElement {
  const el = createElement(iconNode);
  el.setAttribute('width', String(size));
  el.setAttribute('height', String(size));
  el.setAttribute('aria-hidden', 'true');
  return el;
}

export interface TaraIntroModalOptions {
  readonly hasExistingWork: boolean;
  readonly existingEntries: readonly TaraLeaderboardEntry[];
  readonly onStart: () => void;
  readonly onCancel: () => void;
}

export function renderTaraIntroModal(opts: TaraIntroModalOptions): HTMLElement {
  const backdrop = document.createElement('div');
  backdrop.className = 'pv-modal-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-labelledby', 'tara-intro-title');
  backdrop.setAttribute('data-testid', 'tara-intro-modal');

  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) opts.onCancel();
  });

  const modal = document.createElement('div');
  modal.className = 'pv-modal pv-tara-modal';

  const header = document.createElement('div');
  header.className = 'pv-modal-header';

  const titleWrap = document.createElement('div');
  titleWrap.className = 'pv-help-title-wrap';
  const title = document.createElement('h2');
  title.id = 'tara-intro-title';
  title.className = 'pv-modal-title';
  title.textContent = 'Taras utmaning — rita plankarta på tid';
  titleWrap.append(makeIcon(Timer, 18), title);

  const closeIconBtn = document.createElement('button');
  closeIconBtn.type = 'button';
  closeIconBtn.className = 'pv-btn pv-btn-sm';
  closeIconBtn.setAttribute('aria-label', 'Stäng');
  closeIconBtn.appendChild(makeIcon(X));
  closeIconBtn.addEventListener('click', opts.onCancel);
  header.append(titleWrap, closeIconBtn);

  const body = document.createElement('div');
  body.className = 'pv-modal-body';

  const lead = document.createElement('p');
  lead.className = 'pv-tara-lead';
  lead.textContent =
    'Lär dig Plankans arbetsflöde i övningskvarteret Kv. Soluret (ca 2 minuter) — och försök slå Taras rekord. Spoiler: ingen har lyckats hittills.';

  const stepsBox = document.createElement('section');
  stepsBox.className = 'pv-tara-steps-box';
  const stepsHeading = document.createElement('h3');
  stepsHeading.className = 'pv-panel-subheading';
  stepsHeading.textContent = '6 moment från tom karta till godkänt blad';

  const ol = document.createElement('ol');
  ol.className = 'pv-tara-intro-list';
  for (const m of TARA_MILESTONES) {
    const li = document.createElement('li');
    const stepTag = document.createElement('span');
    stepTag.className = 'pv-tara-intro-step-tag';
    stepTag.textContent = m.targetStepLabel;
    const text = document.createElement('span');
    text.textContent = `${m.title} — ${m.instruction}`;
    li.append(stepTag, text);
    ol.appendChild(li);
  }
  stepsBox.append(stepsHeading, ol);

  body.append(lead, stepsBox);

  const bestHuman = getBestHumanTimeMs(opts.existingEntries);
  if (bestHuman !== null) {
    const recordNote = document.createElement('div');
    recordNote.className = 'pv-tara-record-banner';
    const taraTarget = computeTaraRecordMs(bestHuman);
    recordNote.textContent = `Rekord att slå: Tara ${formatChallengeTime(taraTarget)} (Obesegrad)`;
    body.appendChild(recordNote);
  }

  if (opts.hasExistingWork) {
    const pauseNote = document.createElement('div');
    pauseNote.className = 'pv-banner pv-banner-ok';
    pauseNote.textContent =
      'Ditt pågående arbete pausas tryggt i bakgrunden och återställs när du avslutar övningen.';
    body.appendChild(pauseNote);
  }

  const footer = document.createElement('div');
  footer.className = 'pv-modal-footer';

  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'pv-btn';
  cancelBtn.textContent = 'Avbryt';
  cancelBtn.addEventListener('click', opts.onCancel);

  const startBtn = document.createElement('button');
  startBtn.type = 'button';
  startBtn.className = 'pv-btn pv-btn-primary';
  startBtn.setAttribute('data-testid', 'tara-start-btn');
  startBtn.append(makeIcon(Timer), document.createTextNode('Starta klockan!'));
  startBtn.addEventListener('click', opts.onStart);

  footer.append(cancelBtn, startBtn);

  modal.append(header, body, footer);
  backdrop.appendChild(modal);
  return backdrop;
}

export interface TaraHudBarOptions {
  readonly showTip: boolean;
  readonly onToggleTip: (nextShow: boolean) => void;
  readonly onJumpToStep: (step: TaraTargetStep) => void;
  readonly onRestart: () => void;
  readonly onExit: () => void;
}

export interface TaraHudHandle {
  readonly el: HTMLElement;
  updateTimer(elapsedMs: number): void;
  updateProgress(progress: TaraProgressState, activeStep: 1 | 2 | 3 | 4 | 5 | 6): void;
}

export function createTaraHudBar(opts: TaraHudBarOptions): TaraHudHandle {
  const bar = document.createElement('section');
  bar.className = 'pv-tara-bar';
  bar.setAttribute('aria-label', 'Taras utmaning');
  bar.setAttribute('data-testid', 'tara-hud-bar');

  const topRow = document.createElement('div');
  topRow.className = 'pv-tara-bar-main';

  // Left: timer + ghost comment
  const clockWrap = document.createElement('div');
  clockWrap.className = 'pv-tara-clock-wrap';
  const badge = document.createElement('span');
  badge.className = 'pv-tara-badge';
  badge.append(makeIcon(Timer, 14), document.createTextNode('TARAS UTMANING'));

  const timerEl = document.createElement('span');
  timerEl.className = 'pv-tara-clock';
  timerEl.setAttribute('data-testid', 'tara-timer');
  timerEl.textContent = '00:00,0';

  const ghostEl = document.createElement('span');
  ghostEl.className = 'pv-tara-ghost';
  ghostEl.setAttribute('data-testid', 'tara-ghost-text');
  ghostEl.textContent = 'Tara öppnar katalogen…';

  clockWrap.append(badge, timerEl, ghostEl);

  // Middle: 6 milestone pips + current instruction + optional step jump
  const taskWrap = document.createElement('div');
  taskWrap.className = 'pv-tara-task-wrap';

  const pipsEl = document.createElement('div');
  pipsEl.className = 'pv-tara-pips';
  const pipEls: HTMLElement[] = [];
  for (let i = 0; i < TARA_MILESTONES.length; i += 1) {
    const pip = document.createElement('span');
    pip.className = 'pv-tara-pip';
    pip.setAttribute('data-testid', `tara-pip-${TARA_MILESTONES[i].id}`);
    pip.title = `${i + 1}. ${TARA_MILESTONES[i].title}`;
    pip.textContent = String(i + 1);
    pipEls.push(pip);
    pipsEl.appendChild(pip);
  }

  const instrEl = document.createElement('span');
  instrEl.className = 'pv-tara-instr';
  instrEl.setAttribute('data-testid', 'tara-instruction');

  const jumpBtn = document.createElement('button');
  jumpBtn.type = 'button';
  jumpBtn.className = 'pv-btn pv-btn-sm pv-tara-jump-btn';
  jumpBtn.setAttribute('data-testid', 'tara-jump-step-btn');
  jumpBtn.hidden = true;
  let jumpTargetStep: TaraTargetStep | null = null;
  jumpBtn.addEventListener('click', () => {
    if (jumpTargetStep !== null) {
      opts.onJumpToStep(jumpTargetStep);
    }
  });

  taskWrap.append(pipsEl, instrEl, jumpBtn);

  // Right: tip toggle, restart, exit
  const actionsWrap = document.createElement('div');
  actionsWrap.className = 'pv-tara-actions';

  let showTip = opts.showTip;
  const tipBtn = document.createElement('button');
  tipBtn.type = 'button';
  tipBtn.className = showTip ? 'pv-btn pv-btn-sm is-toggled' : 'pv-btn pv-btn-sm';
  tipBtn.setAttribute('data-testid', 'tara-tip-toggle-btn');
  tipBtn.append(makeIcon(HelpCircle, 14), document.createTextNode('Tips'));

  const restartBtn = document.createElement('button');
  restartBtn.type = 'button';
  restartBtn.className = 'pv-btn pv-btn-sm';
  restartBtn.setAttribute('data-testid', 'tara-restart-btn');
  restartBtn.append(makeIcon(RotateCcw, 14), document.createTextNode('Starta om'));
  restartBtn.addEventListener('click', opts.onRestart);

  const exitBtn = document.createElement('button');
  exitBtn.type = 'button';
  exitBtn.className = 'pv-btn pv-btn-sm';
  exitBtn.setAttribute('data-testid', 'tara-exit-btn');
  exitBtn.append(makeIcon(X, 14), document.createTextNode('Avsluta'));
  exitBtn.addEventListener('click', opts.onExit);

  actionsWrap.append(tipBtn, restartBtn, exitBtn);
  topRow.append(clockWrap, taskWrap, actionsWrap);

  const tipRow = document.createElement('div');
  tipRow.className = 'pv-tara-tip-row';
  tipRow.setAttribute('data-testid', 'tara-tip-text');
  tipRow.hidden = !showTip;

  tipBtn.addEventListener('click', () => {
    showTip = !showTip;
    tipBtn.classList.toggle('is-toggled', showTip);
    tipRow.hidden = !showTip;
    opts.onToggleTip(showTip);
  });

  bar.append(topRow, tipRow);

  let latestMilestoneIdx = 0;

  return {
    el: bar,
    updateTimer(elapsedMs: number): void {
      const formatted = formatChallengeTime(elapsedMs);
      if (timerEl.textContent !== formatted) {
        timerEl.textContent = formatted;
      }
      const ghost = getTaraGhostStatus(elapsedMs, latestMilestoneIdx);
      if (ghostEl.textContent !== ghost.text) {
        ghostEl.textContent = ghost.text;
      }
    },
    updateProgress(progress: TaraProgressState, activeStep: 1 | 2 | 3 | 4 | 5 | 6): void {
      latestMilestoneIdx = progress.currentMilestoneIndex;
      const doneSet = new Set(progress.completedIds);

      for (let i = 0; i < TARA_MILESTONES.length; i += 1) {
        const m = TARA_MILESTONES[i];
        const pip = pipEls[i];
        const isDone = doneSet.has(m.id);
        const isActive = !isDone && progress.currentMilestone?.id === m.id;
        pip.classList.toggle('is-done', isDone);
        pip.classList.toggle('is-active', isActive);
        if (isDone) {
          pip.replaceChildren(makeIcon(Check, 12));
        } else {
          pip.textContent = String(i + 1);
        }
      }

      if (progress.currentMilestone) {
        const m = progress.currentMilestone;
        instrEl.textContent = `${m.index + 1}/6 ${m.title}: ${m.instruction}`;
        tipRow.textContent = `Tips: ${m.tip}`;

        if (activeStep !== m.targetStep) {
          jumpTargetStep = m.targetStep;
          jumpBtn.hidden = false;
          jumpBtn.replaceChildren(
            document.createTextNode(`Gå till ${m.targetStepLabel}`),
            makeIcon(ArrowRight, 13),
          );
        } else {
          jumpTargetStep = null;
          jumpBtn.hidden = true;
        }
      } else {
        instrEl.textContent = '6/6 Klar!';
        tipRow.textContent = '';
        jumpTargetStep = null;
        jumpBtn.hidden = true;
      }
    },
  };
}

export interface TaraFinishModalOptions {
  readonly playerTimeMs: number;
  readonly taraTimeMs: number;
  readonly beatPreviousTara: boolean;
  readonly latestRunId: string;
  readonly entries: readonly TaraLeaderboardEntry[];
  readonly onRenameRun: (runId: string, newName: string) => readonly TaraLeaderboardEntry[];
  readonly onPlayAgain: () => void;
  readonly onExplorePlan: () => void;
  readonly onExitAndRestore: () => void;
}

export function renderTaraFinishModal(opts: TaraFinishModalOptions): HTMLElement {
  const backdrop = document.createElement('div');
  backdrop.className = 'pv-modal-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-labelledby', 'tara-finish-title');
  backdrop.setAttribute('data-testid', 'tara-finish-modal');

  const modal = document.createElement('div');
  modal.className = 'pv-modal pv-tara-modal pv-tara-finish-modal';

  const header = document.createElement('div');
  header.className = 'pv-modal-header';

  const titleWrap = document.createElement('div');
  titleWrap.className = 'pv-help-title-wrap';
  const title = document.createElement('h2');
  title.id = 'tara-finish-title';
  title.className = 'pv-modal-title';
  title.textContent = opts.beatPreviousTara
    ? 'Nytt personbästa — men Tara hann ändå före!'
    : 'Målgång — godkänd detaljplan på tid!';
  titleWrap.append(makeIcon(Trophy, 18), title);

  const closeIconBtn = document.createElement('button');
  closeIconBtn.type = 'button';
  closeIconBtn.className = 'pv-btn pv-btn-sm';
  closeIconBtn.setAttribute('aria-label', 'Stäng och återställ');
  closeIconBtn.appendChild(makeIcon(X));
  closeIconBtn.addEventListener('click', opts.onExitAndRestore);
  header.append(titleWrap, closeIconBtn);

  const body = document.createElement('div');
  body.className = 'pv-modal-body';

  if (opts.beatPreviousTara) {
    const punch = document.createElement('div');
    punch.className = 'pv-tara-record-banner';
    punch.textContent = `Du slog Taras gamla tid — men Tara råkade precis rita om sin plankarta ${formatDeltaSeconds(opts.playerTimeMs - opts.taraTimeMs)} snabbare!`;
    body.appendChild(punch);
  }

  // Score comparison cards
  const initialRows = buildLeaderboardRows(opts.entries, opts.latestRunId);
  const myRank = initialRows.find((r) => r.isLatestRun)?.rank ?? 2;
  const rankLabel = myRank === 2 ? '2:a plats' : `${myRank}:e plats`;

  const scoreGrid = document.createElement('div');
  scoreGrid.className = 'pv-tara-score-grid';

  const playerCard = document.createElement('div');
  playerCard.className = 'pv-tara-score-card';
  const pLabel = document.createElement('div');
  pLabel.className = 'pv-tara-score-label';
  pLabel.textContent = `Din tid (${rankLabel})`;
  const pVal = document.createElement('div');
  pVal.className = 'pv-tara-score-value';
  pVal.setAttribute('data-testid', 'tara-finish-player-time');
  pVal.textContent = formatChallengeTime(opts.playerTimeMs);
  const pSub = document.createElement('div');
  pSub.className = 'pv-tara-score-sub';
  pSub.textContent = '0 fel i PBL & NGP v4.1';
  playerCard.append(pLabel, pVal, pSub);

  const taraCard = document.createElement('div');
  taraCard.className = 'pv-tara-score-card is-tara';
  const tLabel = document.createElement('div');
  tLabel.className = 'pv-tara-score-label';
  tLabel.append(makeIcon(Award, 14), document.createTextNode('Tara (#1, obesegrad)'));
  const tVal = document.createElement('div');
  tVal.className = 'pv-tara-score-value';
  tVal.setAttribute('data-testid', 'tara-finish-tara-time');
  tVal.textContent = formatChallengeTime(opts.taraTimeMs);
  const tSub = document.createElement('div');
  tSub.className = 'pv-tara-score-sub';
  tSub.textContent = `−${formatDeltaSeconds(opts.playerTimeMs - opts.taraTimeMs)} snabbare`;
  taraCard.append(tLabel, tVal, tSub);

  scoreGrid.append(playerCard, taraCard);
  body.appendChild(scoreGrid);

  // Tribute to Tara
  const tribute = document.createElement('blockquote');
  tribute.className = 'pv-tara-tribute';
  tribute.textContent =
    'Tillägnad Tara — som alltid hann rita plankartan snabbare än alla andra. Tack för farten, skärpan och alla fina planer genom åren. Njut av pensionen!';
  body.appendChild(tribute);

  // Leaderboard + name input
  const lbSection = document.createElement('section');
  lbSection.className = 'pv-tara-leaderboard-section';
  const lbHeading = document.createElement('h3');
  lbHeading.className = 'pv-panel-subheading';
  lbHeading.textContent = 'Topplista (kampen om 2:a plats)';

  const nameRow = document.createElement('div');
  nameRow.className = 'pv-tara-name-row';
  const nameInput = document.createElement('input');
  nameInput.type = 'text';
  nameInput.className = 'pv-input';
  nameInput.maxLength = 32;
  nameInput.placeholder = 'Ditt namn eller initialer…';
  nameInput.setAttribute('data-testid', 'tara-player-name-input');
  const saveNameBtn = document.createElement('button');
  saveNameBtn.type = 'button';
  saveNameBtn.className = 'pv-btn pv-btn-sm';
  saveNameBtn.setAttribute('data-testid', 'tara-save-name-btn');
  saveNameBtn.textContent = 'Spara namn';
  nameRow.append(nameInput, saveNameBtn);

  const table = document.createElement('table');
  table.className = 'pv-table pv-tara-leaderboard-table';
  table.setAttribute('data-testid', 'tara-leaderboard');
  const thead = document.createElement('thead');
  const headRow = document.createElement('tr');
  for (const col of ['#', 'Planritare', 'Tid', 'Efter Tara']) {
    const th = document.createElement('th');
    th.textContent = col;
    headRow.appendChild(th);
  }
  thead.appendChild(headRow);
  const tbody = document.createElement('tbody');
  table.append(thead, tbody);

  const renderRows = (currentEntries: readonly TaraLeaderboardEntry[]): void => {
    tbody.replaceChildren();
    const rows = buildLeaderboardRows(currentEntries, opts.latestRunId);
    for (const r of rows) {
      const tr = document.createElement('tr');
      if (r.isTara) tr.className = 'pv-tara-row-tara';
      else if (r.isLatestRun) tr.className = 'pv-tara-row-latest';

      const tdRank = document.createElement('td');
      tdRank.className = 'pv-mono';
      tdRank.textContent = String(r.rank);

      const tdName = document.createElement('td');
      tdName.textContent = r.badge ? `${r.name} (${r.badge})` : r.name;

      const tdTime = document.createElement('td');
      tdTime.className = 'pv-mono';
      tdTime.textContent = formatChallengeTime(r.timeMs);

      const tdDelta = document.createElement('td');
      tdDelta.className = 'pv-mono';
      tdDelta.textContent = r.deltaMs === null ? '—' : `+${formatDeltaSeconds(r.deltaMs)}`;

      tr.append(tdRank, tdName, tdTime, tdDelta);
      tbody.appendChild(tr);
    }
  };
  renderRows(opts.entries);

  const commitName = (): void => {
    const updated = opts.onRenameRun(opts.latestRunId, nameInput.value);
    renderRows(updated);
  };
  saveNameBtn.addEventListener('click', commitName);
  nameInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      commitName();
    }
  });

  lbSection.append(lbHeading, nameRow, table);
  body.appendChild(lbSection);

  const footer = document.createElement('div');
  footer.className = 'pv-modal-footer';

  const restoreBtn = document.createElement('button');
  restoreBtn.type = 'button';
  restoreBtn.className = 'pv-btn';
  restoreBtn.setAttribute('data-testid', 'tara-close-restore-btn');
  restoreBtn.textContent = 'Avsluta & återställ';
  restoreBtn.addEventListener('click', opts.onExitAndRestore);

  const exploreBtn = document.createElement('button');
  exploreBtn.type = 'button';
  exploreBtn.className = 'pv-btn';
  exploreBtn.setAttribute('data-testid', 'tara-explore-btn');
  exploreBtn.textContent = 'Utforska planen i 5 Blad';
  exploreBtn.addEventListener('click', opts.onExplorePlan);

  const againBtn = document.createElement('button');
  againBtn.type = 'button';
  againBtn.className = 'pv-btn pv-btn-primary';
  againBtn.setAttribute('data-testid', 'tara-play-again-btn');
  againBtn.append(makeIcon(RotateCcw), document.createTextNode('Spela igen'));
  againBtn.addEventListener('click', opts.onPlayAgain);

  footer.append(restoreBtn, exploreBtn, againBtn);
  modal.append(header, body, footer);
  backdrop.appendChild(modal);
  return backdrop;
}
