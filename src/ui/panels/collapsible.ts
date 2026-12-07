/**
 * Hjälpare för hopfällbara sektioner i högerpanelen utan full DOM-ombyggnad.
 */
export function makeCollapsibleCard(
  headingEl: HTMLElement,
  sectionId: string,
  collapsedSections: Set<string> | undefined,
  options?: {
    readonly className?: string;
    readonly testId?: string;
  },
): { card: HTMLElement; body: HTMLDivElement } {
  const card = document.createElement('section');
  card.className = options?.className ?? 'pv-card';
  if (options?.testId) {
    card.setAttribute('data-testid', options.testId);
  }

  const body = document.createElement('div');
  body.className = 'pv-card-body';

  if (!collapsedSections) {
    card.append(headingEl, body);
    return { card, body };
  }

  let collapsed = collapsedSections.has(sectionId);
  const toggleBtn = document.createElement('button');
  toggleBtn.type = 'button';
  toggleBtn.className = 'pv-card-toggle';
  toggleBtn.setAttribute('data-testid', `section-toggle-${sectionId}`);

  const labelSpan = document.createElement('span');
  labelSpan.className = 'pv-card-toggle-label';
  while (headingEl.firstChild) {
    labelSpan.appendChild(headingEl.firstChild);
  }

  const indicator = document.createElement('span');
  indicator.className = 'pv-card-toggle-ind';
  indicator.setAttribute('aria-hidden', 'true');

  toggleBtn.append(labelSpan, indicator);
  headingEl.classList.add('pv-card-title-collapsible');
  headingEl.appendChild(toggleBtn);

  const sync = (): void => {
    toggleBtn.setAttribute('aria-expanded', String(!collapsed));
    indicator.textContent = collapsed ? '+' : '−';
    body.hidden = collapsed;
    card.classList.toggle('is-collapsed', collapsed);
  };

  toggleBtn.addEventListener('click', () => {
    collapsed = !collapsed;
    if (collapsed) collapsedSections.add(sectionId);
    else collapsedSections.delete(sectionId);
    sync();
  });

  sync();
  card.append(headingEl, body);
  return { card, body };
}

export function attachCollapsibleHeading(
  headingEl: HTMLElement,
  bodyEl: HTMLElement,
  sectionId: string,
  collapsedSections: Set<string> | undefined,
  cardEl?: HTMLElement,
): void {
  if (!collapsedSections) return;
  let collapsed = collapsedSections.has(sectionId);

  const toggleBtn = document.createElement('button');
  toggleBtn.type = 'button';
  toggleBtn.className = 'pv-card-toggle';
  toggleBtn.setAttribute('data-testid', `section-toggle-${sectionId}`);

  const labelSpan = document.createElement('span');
  labelSpan.className = 'pv-card-toggle-label';
  while (headingEl.firstChild) {
    labelSpan.appendChild(headingEl.firstChild);
  }

  const indicator = document.createElement('span');
  indicator.className = 'pv-card-toggle-ind';
  indicator.setAttribute('aria-hidden', 'true');

  toggleBtn.append(labelSpan, indicator);
  headingEl.classList.add('pv-card-title-collapsible');
  headingEl.appendChild(toggleBtn);

  const sync = (): void => {
    toggleBtn.setAttribute('aria-expanded', String(!collapsed));
    indicator.textContent = collapsed ? '+' : '−';
    bodyEl.hidden = collapsed;
    cardEl?.classList.toggle('is-collapsed', collapsed);
  };

  toggleBtn.addEventListener('click', () => {
    collapsed = !collapsed;
    if (collapsed) collapsedSections.add(sectionId);
    else collapsedSections.delete(sectionId);
    sync();
  });

  sync();
}
