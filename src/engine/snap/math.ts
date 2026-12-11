export function normalizeDeg360(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

export function angleDiffDeg(a: number, b: number): number {
  const diff = (((a - b + 180.0) % 360.0) + 360.0) % 360.0 - 180.0;
  return Math.abs(diff);
}
