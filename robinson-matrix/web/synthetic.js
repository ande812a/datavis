// Fallback data in the same shape as export_pooled.py, so the page runs
// before the real matrices have been exported.

import { deviation } from "./deviation.js";

const CODES = [
  "CN", "SG", "JP", "HK", "US", "AU", "CA", "IN", "BR", "GB", "FR", "IT",
  "DE", "PL", "CZ", "ES", "CH", "SE", "NL", "RU", "KR", "TW", "MX", "AR",
  "NO", "FI", "DK", "BE", "AT", "PT", "IE", "IL", "TR", "UA", "ZA", "NG",
  "ID", "VN", "PH", "TH", "MY", "PK", "EG", "KE", "CO", "CL", "PE", "NZ",
  "RO", "HU",
];

// Points on a noisy 1-D line -> Gaussian similarity gives a near-Robinson
// matrix; observed weights scatter around a fixed expected value.
function makeEntry(k, method, rand) {
  const codes = CODES.slice(0, k);
  const pos = codes.map((_, i) => i / k + (rand() - 0.5) * 0.08);
  const order = d3.range(k).sort((a, b) => pos[a] - pos[b]);
  const sim = (a, b) => Math.exp(-((pos[a] - pos[b]) ** 2) / 0.02);
  const grid = (f) => order.map((i) => order.map((j) => f(i, j)));

  const observed = grid((i, j) => (i === j ? 0 : Math.round(1000 * sim(i, j) * (0.5 + rand()))));
  return {
    k, method, eu_mode: "synthetic",
    labels: order.map((i) => codes[i]),
    loss: 0,
    deviation: observed.map((row) => row.map((o) => deviation(o, 500))),
    observed,
    expected: grid(() => 500),
  };
}

export function syntheticData() {
  const rand = d3.randomLcg(42);
  return {
    periods: ["2020 Q1", "2026 Q2"],
    matrices: ["mean", "sum"].flatMap((m) => [10, 20, 30, 40, 50].map((k) => makeEntry(k, m, rand))),
  };
}
