/**
 * Keeps a scale <select> in step with the map after free zoom (wheel, pinch,
 * fit). Standard scales are selected as they are; any other scale is shown in
 * a single extra option marked as the current free scale.
 */
export function syncScaleSelect(select: HTMLSelectElement, scale: number): void {
  const value = String(Math.round(scale));
  const existing = Array.from(select.options).find(
    (o) => o.value === value && o.dataset.freeScale !== 'true',
  );
  let free = Array.from(select.options).find((o) => o.dataset.freeScale === 'true');
  if (existing) {
    free?.remove();
    select.value = value;
    return;
  }
  if (!free) {
    free = document.createElement('option');
    free.dataset.freeScale = 'true';
  }
  free.value = value;
  free.textContent = `1:${value}`;
  // Keep the options sorted by scale
  const after = Array.from(select.options).find(
    (o) => o !== free && Number(o.value) > Number(value),
  );
  select.insertBefore(free, after ?? null);
  select.value = value;
}
