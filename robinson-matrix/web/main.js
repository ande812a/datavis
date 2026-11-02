// Robinson Matrix Explorer — entry point.
//
// Data contract (written by ../export_pooled.py): one matrix per (K, method)
// pooling every quarter.
//   { periods: ["2020 Q1", ...],
//     matrices: [ { k, method,     // "mean" | "sum": how quarters are pooled
//                   eu_mode, labels, loss,
//                   deviation,     // pooled log2(observed / expected), row -> col
//                   observed,      // summed over all quarters
//                   expected },    // summed per-quarter out_row * in_col / total
//                 ... ] }
// and data/timeseries.json (written by ../export_timeseries.py):
//   { periods, total, out: {code: []}, in: {code: []}, observed: {"A|B": []} }

import { drawMatrix, countryName } from "./matrix.js";
import { drawHorizon, drawHorizonKey } from "./horizon.js";
import { deviationScale, ratioLabel, MAX_DOUBLINGS } from "./deviation.js";
import { syntheticData } from "./synthetic.js";

const DATA_URL = "data/pooled.json";
const SERIES_URL = "data/timeseries.json";

const state = {
  data: null,        // full JSON
  series: null,      // quarterly time series, or null if not exported
  k: null,           // selected top-K
  method: "mean",    // how the quarters are pooled: "mean" | "sum"
  tail: 0.05,        // colour range: percentiles tail .. 1 - tail
  selected: null,    // pinned economy label
  picked: [],        // selected connections "A|B", in click order
};


// ------------------------------------------------------------- data
async function loadData() {
  try {
    // no-cache: always revalidate, so a re-run export shows up on reload
    const res = await fetch(DATA_URL, { cache: "no-cache" });
    if (!res.ok) throw new Error(res.statusText);
    return await res.json();
  } catch {
    const banner = document.getElementById("banner");
    banner.hidden = false;
    banner.textContent =
      `No ${DATA_URL} found — showing synthetic data. ` +
      "Run export_pooled.py to generate the real matrices.";
    return syntheticData();
  }
}

async function loadSeries() {
  try {
    const res = await fetch(SERIES_URL, { cache: "no-cache" });
    if (!res.ok) throw new Error(res.statusText);
    return await res.json();
  } catch {
    return null;
  }
}

// log2(observed / expected) per quarter for one connection (not clamped:
// the horizon bands follow the colour range); null (no data) where the pair
// is missing from the data that quarter or nothing is expected.
function connectionSeries(key) {
  const [src, dst] = key.split("|");
  const { periods, total, out, in: inW, observed } = state.series;
  const obs = observed[key] ?? periods.map(() => 0);
  const exp = periods.map((_, t) => ((out[src]?.[t] ?? 0) * (inW[dst]?.[t] ?? 0)) / total[t]);
  const values = periods.map((_, t) =>
    (obs[t] > 0 && exp[t] > 0 ? Math.log2(obs[t] / exp[t]) : null));
  return { key, src, dst, values, observed: obs, expected: exp };
}

function currentEntry() {
  return state.data.matrices.find((m) => m.k === state.k && m.method === state.method);
}

const METHOD_HINTS = {
  mean: "Each cell is the average of the quarterly log ratios, so every quarter counts equally.",
  sum: "Each cell is total observed / total expected, so quarters with more activity count more.",
};

// --------------------------------------------------------- controls
function initControls() {
  const ks = [...new Set(state.data.matrices.map((m) => m.k))].sort((a, b) => a - b);
  state.k = ks.includes(20) ? 20 : ks[0];

  d3.select("#k-select")
    .selectAll("option")
    .data(ks)
    .join("option")
    .attr("value", (d) => d)
    .property("selected", (d) => d === state.k)
    .text((d) => d);

  d3.select("#k-select").on("change", (e) => {
    state.k = +e.target.value;
    state.selected = null;
    render();
  });

  // same as clicking a country code; "" (None) clears the selection
  d3.select("#country-select").on("change", (e) => {
    const code = e.target.value;
    if (code) selectCountry(code, currentEntry().labels);
    else if (state.selected) selectCountry(state.selected);
  });

  d3.selectAll("#range-toggle button").on("click", (e) => {
    state.tail = +e.currentTarget.dataset.tail;
    render();
  });

  d3.selectAll("#method-toggle button").on("click", (e) => {
    state.method = e.currentTarget.dataset.method;
    render();
  });

  d3.select("#clear-picked").on("click", () => {
    state.picked = [];
    state.selected = null;
    render();
  });
}

// Clicking a country code pins its row and column and shows its pair with
// every other economy in the matrix (in matrix order, the country as A, so
// red = country -> other is further above expected). Clicking it again
// clears both.
function selectCountry(label, labels) {
  if (state.selected === label) {
    state.selected = null;
    state.picked = [];
  } else {
    state.selected = label;
    state.picked = labels.filter((o) => o !== label).map((o) => `${label}|${o}`);
  }
  render();
}

function togglePicked(key) {
  state.picked = state.picked.includes(key)
    ? state.picked.filter((k) => k !== key)
    : [...state.picked, key];
  render();
}

function addPicked(keys) {
  state.picked = [...state.picked, ...keys.filter((k) => !state.picked.includes(k))];
  render();
}

// The picked connections as country pairs; A is the source of the first
// picked direction. Each pair carries both directions, drawn as two horizon
// rows (A -> B over B -> A). Sorted by the mean of both directions over all
// quarters, highest first, with missing quarters counted as 1/8x as in the
// pooled mean (otherwise pairs reported only in their rare high quarters
// rise to the top); pairs without any data go last.
function pickedPairs() {
  const pairs = new Map();
  for (const key of state.picked) {
    const [src, dst] = key.split("|");
    const id = [src, dst].sort().join("|");
    if (pairs.has(id)) continue;
    pairs.set(id, {
      key: id, a: src, b: dst,
      ab: connectionSeries(`${src}|${dst}`),
      ba: connectionSeries(`${dst}|${src}`),
    });
  }
  const score = (p) => {
    const values = [...p.ab.values, ...p.ba.values];
    return values.every((v) => v === null) ? -Infinity
      : d3.mean(values, (v) => v ?? -MAX_DOUBLINGS);
  };
  return d3.sort(pairs.values(), (p) => -score(p));
}

function removePair(id) {
  const [x, y] = id.split("|");
  state.picked = state.picked.filter((k) => k !== `${x}|${y}` && k !== `${y}|${x}`);
  render();
}

// ---------------------------------------------------------- horizon
function renderHorizon(color) {
  const panel = d3.select("#horizon-panel");
  const open = state.picked.length > 0;
  d3.select(".layout").classed("has-picked", open);
  panel.attr("hidden", open ? null : true);
  if (!open) return;

  const body = document.getElementById("horizon");
  if (!state.series) {
    body.innerHTML = '<p class="muted">No data/timeseries.json found — run export_timeseries.py.</p>';
    return;
  }
  const focus = state.selected;
  d3.select("#horizon-title").text(
    focus ? `${countryName(focus)} (${focus}) · all connections` : "Selected connections",
  );
  d3.select("#horizon-sub").text(
    `${state.series.periods[0]} – ${state.series.periods.at(-1)} · ` +
    "each connection vs its expected weight",
  );
  const [lo, , hi] = color.domain();
  drawHorizonKey(document.getElementById("horizon-key"), { lo, hi });
  drawHorizon(body, pickedPairs(), state.series.periods, {
    axis: document.getElementById("horizon-axis"),
    countryName,
    range: { lo, hi },
    onRemove: removePair,
  });
}

// ----------------------------------------------------------- render
function render() {
  const entry = currentEntry();

  const periods = state.data.periods;
  d3.select("#subtitle").text(
    `${periods[0]} – ${periods.at(-1)} · ${periods.length} quarters · EU: ${entry.eu_mode}`,
  );
  d3.selectAll("#method-toggle button")
    .attr("aria-pressed", (d, i, nodes) => String(nodes[i].dataset.method === state.method));
  d3.select("#method-hint").text(METHOD_HINTS[state.method]);
  d3.selectAll("#range-toggle button")
    .attr("aria-pressed", (d, i, nodes) => String(+nodes[i].dataset.tail === state.tail));

  // colour range from this matrix's observed connections
  const values = entry.deviation.flatMap((row, i) =>
    row.filter((v, j) => i !== j && v !== null && entry.observed[i][j] > 0));
  const color = deviationScale(values, state.tail);
  d3.select("#stat-loss").text(entry.loss.toFixed(3));
  d3.select("#stat-n").text(entry.labels.length);

  // country options: the economies in this matrix, by name
  const options = [null, ...d3.sort(entry.labels, (c) => countryName(c))];
  d3.select("#country-select").selectAll("option").data(options).join("option")
    .attr("value", (c) => c ?? "")
    .text((c) => (c ? `${countryName(c)} (${c})` : "None"));
  d3.select("#country-select").property("value", state.selected ?? "");

  // the panel goes first: it changes how much width the matrix gets
  renderHorizon(color);
  drawMatrix(document.getElementById("matrix"), entry, {
    color,
    selected: state.selected,
    onSelect: (label) => selectCountry(label, entry.labels),
    // both directions of every pair are in the horizon panel, so outline both
    picked: new Set(state.picked.flatMap((k) => [k, k.split("|").reverse().join("|")])),
    onPick: togglePicked,
    onPickMany: addPicked,
  });
  drawLegend(document.getElementById("legend"), color);
}

// Vertical bar: the upper percentile at the top, 1x in the middle, the lower
// percentile at the bottom (each half has its own ratio steps), titled along
// its right side, with a grey "no data" swatch underneath.
const TICK_RATIOS = [1 / 128, 1 / 64, 1 / 32, 1 / 16, 1 / 8, 1 / 4, 1 / 2, 1, 2, 4, 8, 16, 32, 64, 128];
const MIN_TICK_GAP = 13; // px between tick labels

function drawLegend(el, color) {
  const w = 72, barH = 240, h = barH + 26;
  const [lo, , hi] = color.domain();
  const y = d3.scaleLinear([hi, 0, lo], [6, barH / 2, barH - 6]);
  const svg = d3.select(el).selectAll("svg").data([null]).join("svg")
    .attr("viewBox", `0 0 ${w} ${h}`).attr("width", w).attr("height", h);

  // y is linear in colour position, so the gradient is plain viridis
  const grad = svg.selectAll("defs").data([null]).join("defs")
    .selectAll("linearGradient").data([null]).join("linearGradient")
    .attr("id", "legend-grad")
    .attr("x1", 0).attr("y1", 1).attr("x2", 0).attr("y2", 0);
  grad.selectAll("stop").data(d3.range(0, 1.001, 0.05)).join("stop")
    .attr("offset", (t) => `${t * 100}%`)
    .attr("stop-color", d3.interpolateViridis);

  svg.selectAll("rect.legend-bar").data([null]).join("rect")
    .attr("class", "legend-bar")
    .attr("x", 4).attr("y", 6).attr("width", 10).attr("height", barH - 12)
    .attr("rx", 3).attr("fill", "url(#legend-grad)");

  // ends (labelled as bounds), then powers of two that keep their distance
  const ticks = [{ v: hi, t: `≥${ratioLabel(hi)}` }, { v: lo, t: `≤${ratioLabel(lo)}` }];
  for (const r of TICK_RATIOS) {
    const v = Math.log2(r);
    if (v > lo && v < hi && ticks.every((k) => Math.abs(y(k.v) - y(v)) >= MIN_TICK_GAP)) {
      ticks.push({ v, t: ratioLabel(v) });
    }
  }
  const axis = d3.axisRight(y)
    .tickValues(ticks.map((k) => k.v))
    .tickFormat((v) => ticks.find((k) => k.v === v).t)
    .tickSize(3);
  svg.selectAll("g.legend-axis").data([null]).join("g")
    .attr("class", "legend-axis")
    .attr("transform", "translate(15,0)").call(axis)
    .call((g) => g.select(".domain").remove());

  svg.selectAll("text.legend-title").data([null]).join("text")
    .attr("class", "legend-title")
    .attr("transform", `translate(${w - 4},${barH / 2}) rotate(-90)`)
    .attr("text-anchor", "middle")
    .text("Observed / expected");

  // same grey as the no-data cells
  svg.selectAll("rect.cell.self").data([null]).join("rect")
    .attr("class", "cell self")
    .attr("x", 4).attr("y", barH + 4).attr("width", 10).attr("height", 10).attr("rx", 2);
  svg.selectAll("text.legend-nodata").data([null]).join("text")
    .attr("class", "legend-nodata")
    .attr("x", 20).attr("y", barH + 9).attr("dominant-baseline", "middle")
    .text("no data");
}

// ------------------------------------------------------------- boot
[state.data, state.series] = await Promise.all([loadData(), loadSeries()]);
initControls();
render();
window.addEventListener("resize", () => render());
