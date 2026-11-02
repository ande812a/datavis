// Shared encoding of "observed vs expected" for the matrix and the horizon
// charts: v = log2(observed / expected), so each unit is a doubling.

export const MAX_DOUBLINGS = 3; // clamp at 8x / 1/8x

// Classic horizon-graph bands (ColorBrewer Reds / Blues): light -> dark per
// doubling, so the darkest colour always marks the largest deviation.
// Red = above expected, blue = below.
export const POS = ["#fcae91", "#fb6a4a", "#cb181d"];
export const NEG = ["#9ecae1", "#4292c6", "#08519c"];
// log2(observed / expected), clamped; observed 0 counts as the minimum.
// null when nothing is expected (economy absent) — no value to show.
export function deviation(observed, expected) {
  if (!(expected > 0)) return null;
  const v = observed > 0 ? Math.log2(observed / expected) : -MAX_DOUBLINGS;
  return Math.max(-MAX_DOUBLINGS, Math.min(MAX_DOUBLINGS, v));
}

// Matrix cells: viridis fitted to the data. The lower half of the scale
// spans the `tail` percentile up to 1x, the upper half 1x up to the
// 1 - tail percentile, so 1x is always the middle colour (teal) and each
// side uses its full half; values beyond either end take the end colour.
export function deviationScale(values, tail) {
  const lo = Math.min(d3.quantile(values, tail) ?? -1, -0.05);
  const hi = Math.max(d3.quantile(values, 1 - tail) ?? 1, 0.05);
  return d3.scaleDiverging(d3.interpolateViridis).domain([lo, 0, hi]).clamp(true);
}

// log2 ratio -> "2.8×" / "1/6.8×"
const trim = (r) => String(+r.toFixed(r < 10 ? 1 : 0));
export const ratioLabel = (v) => {
  const r = 2 ** v;
  return r >= 1 ? `${trim(r)}×` : `1/${trim(1 / r)}×`;
};
