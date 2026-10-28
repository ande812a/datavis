// Fallback data in the same shape as export_json.py, so the page runs
// before the real matrices have been exported.

const CODES = [
  "CN", "SG", "JP", "HK", "US", "AU", "CA", "IN", "BR", "GB", "FR", "IT",
  "DE", "PL", "CZ", "ES", "CH", "SE", "NL", "RU", "KR", "TW", "MX", "AR",
  "NO", "FI", "DK", "BE", "AT", "PT", "IE", "IL", "TR", "UA", "ZA", "NG",
  "ID", "VN", "PH", "TH", "MY", "PK", "EG", "KE", "CO", "CL", "PE", "NZ",
  "RO", "HU",
];

// Points on a noisy 1-D line -> Gaussian similarity gives a near-Robinson
// matrix; observed weights scatter around a fixed expected value.
function makeEntry(k, rand) {
  const codes = CODES.slice(0, k);
  const pos = codes.map((_, i) => i / k + (rand() - 0.5) * 0.08);
  const order = d3.range(k).sort((a, b) => pos[a] - pos[b]);
  const sim = (a, b) => Math.exp(-((pos[a] - pos[b]) ** 2) / 0.02);
  const grid = (f) => order.map((i) => order.map((j) => f(i, j)));

  return {
    year: 2026, quarter: 1, k, eu_mode: "members", normalize: "synthetic",
    labels: order.map((i) => codes[i]),
    loss: 0,
    values: grid((i, j) => +sim(i, j).toFixed(4)),
    observed: grid((i, j) => (i === j ? 0 : Math.round(1000 * sim(i, j) * (0.5 + rand())))),
    expected: grid(() => 500),
  };
}

export function syntheticData() {
  const rand = d3.randomLcg(42);
  return { matrices: [10, 20, 30, 40, 50].map((k) => makeEntry(k, rand)) };
}
