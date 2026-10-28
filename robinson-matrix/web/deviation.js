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

// Matrix cells: viridis from 1/8x (dark purple) through 1x (teal) to 8x
// (yellow) above expected.
export const deviationColor = d3.scaleSequential(d3.interpolateViridis)
  .domain([-MAX_DOUBLINGS, MAX_DOUBLINGS])
  .clamp(true);

const FRACTIONS = { 1: "½", 2: "¼", 3: "⅛" };
export const ratioLabel = (v) =>
  v === 0 ? "1×" : v > 0 ? `${2 ** v}×` : `${FRACTIONS[-v]}×`;
