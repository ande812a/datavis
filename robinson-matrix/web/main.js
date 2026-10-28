// Robinson Matrix Explorer — entry point.
//
// Data contract (written by ../export_json.py):
//   { matrices: [ { year, quarter, k, eu_mode, normalize, labels, loss,
//                   order,       // "deviation" | "cosine": what was seriated
//                   values,      // the similarity the order was optimized on
//                   observed,    // directed weight, row -> column (cell colour)
//                   expected },  // out_row * in_col / total
//                 ... ] }
// and data/timeseries.json (written by ../export_timeseries.py):
//   { periods, total, out: {code: []}, in: {code: []}, observed: {"A|B": []} }

import { drawMatrix, countryName } from "./matrix.js";
import { drawHorizon, drawHorizonKey } from "./horizon.js";
import { deviation, deviationColor, ratioLabel, MAX_DOUBLINGS } from "./deviation.js";
import { syntheticData } from "./synthetic.js";

const DATA_URL = "data/matrices.json";
const SERIES_URL = "data/timeseries.json";

const state = {
  data: null,        // full JSON
  series: null,      // quarterly time series, or null if not exported
  k: null,           // selected top-K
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
      "Run export_json.py to generate the real matrices.";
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

// log2(observed / expected) per quarter for one connection; null where the
// expected weight is 0 (an economy absent that quarter). Observed 0 is
// clamped to the darkest red band.
function connectionSeries(key) {
  const [src, dst] = key.split("|");
  const { periods, total, out, in: inW, observed } = state.series;
  const obs = observed[key] ?? periods.map(() => 0);
  const exp = periods.map((_, t) => ((out[src]?.[t] ?? 0) * (inW[dst]?.[t] ?? 0)) / total[t]);
  const values = periods.map((_, t) => deviation(obs[t], exp[t]));
  return { key, src, dst, values, observed: obs, expected: exp };
}

function currentEntry() {
  return state.data.matrices.find((m) => m.k === state.k);
}

// --------------------------------------------------------- controls
function initControls() {
  const ks = state.data.matrices.map((m) => m.k).sort((a, b) => a - b);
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

  d3.select("#clear-picked").on("click", () => {
    state.picked = [];
    render();
  });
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

// The picked connections as country pairs, in the order first picked; A is
// the source of the first picked direction. Each pair gets one value per
// quarter: how much more A -> B deviates from its expected weight than
// B -> A does, in doublings (positive = leans A -> B, negative = B -> A).
function pickedPairs() {
  const pairs = new Map();
  for (const key of state.picked) {
    const [src, dst] = key.split("|");
    const id = [src, dst].sort().join("|");
    if (pairs.has(id)) continue;
    const ab = connectionSeries(`${src}|${dst}`);
    const ba = connectionSeries(`${dst}|${src}`);
    const values = ab.values.map((v, t) =>
      v === null || ba.values[t] === null ? null
        : Math.max(-MAX_DOUBLINGS, Math.min(MAX_DOUBLINGS, v - ba.values[t])));
    pairs.set(id, { key: id, a: src, b: dst, ab, ba, values });
  }
  return [...pairs.values()];
}

function removePair(id) {
  const [x, y] = id.split("|");
  state.picked = state.picked.filter((k) => k !== `${x}|${y}` && k !== `${y}|${x}`);
  render();
}

// ---------------------------------------------------------- horizon
function renderHorizon() {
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
  d3.select("#horizon-sub").text(
    `${state.series.periods[0]} – ${state.series.periods.at(-1)} · ` +
    "which direction is further above expected",
  );
  drawHorizonKey(document.getElementById("horizon-key"));
  drawHorizon(body, pickedPairs(), state.series.periods, {
    countryName,
    onRemove: removePair,
  });
}

// ----------------------------------------------------------- render
function render() {
  const entry = currentEntry();

  d3.select("#subtitle").text(
    `${entry.year} Q${entry.quarter} · EU: ${entry.eu_mode} · ordered by ` +
    (entry.order === "cosine" ? "cosine similarity" : "observed / expected"),
  );
  d3.select("#stat-loss").text(entry.loss.toFixed(3));
  d3.select("#stat-n").text(entry.labels.length);

  // the panel goes first: it changes how much width the matrix gets
  renderHorizon();
  drawMatrix(document.getElementById("matrix"), entry, {
    color: deviationColor,
    selected: state.selected,
    onSelect: (label) => {
      state.selected = state.selected === label ? null : label;
      render();
    },
    // both directions of every pair are in the horizon panel, so outline both
    picked: new Set(state.picked.flatMap((k) => [k, k.split("|").reverse().join("|")])),
    onPick: togglePicked,
    onPickMany: addPicked,
  });
  drawLegend(document.getElementById("legend"));
}

// Vertical diverging bar: 8x above expected at the top, 1/8x at the bottom,
// titled along its right side.
function drawLegend(el) {
  const w = 72, h = 240;
  const svg = d3.select(el).selectAll("svg").data([null]).join("svg")
    .attr("viewBox", `0 0 ${w} ${h}`).attr("width", w).attr("height", h);

  const grad = svg.selectAll("defs").data([null]).join("defs")
    .selectAll("linearGradient").data([null]).join("linearGradient")
    .attr("id", "legend-grad")
    .attr("x1", 0).attr("y1", 1).attr("x2", 0).attr("y2", 0);
  grad.selectAll("stop").data(d3.range(-MAX_DOUBLINGS, MAX_DOUBLINGS + 0.01, 0.25)).join("stop")
    .attr("offset", (v) => `${((v + MAX_DOUBLINGS) / (2 * MAX_DOUBLINGS)) * 100}%`)
    .attr("stop-color", deviationColor);

  svg.selectAll("rect").data([null]).join("rect")
    .attr("x", 4).attr("y", 6).attr("width", 10).attr("height", h - 12)
    .attr("rx", 3).attr("fill", "url(#legend-grad)");

  const axis = d3.axisRight(d3.scaleLinear([MAX_DOUBLINGS, -MAX_DOUBLINGS], [6, h - 6]))
    .tickValues(d3.range(-MAX_DOUBLINGS, MAX_DOUBLINGS + 1))
    .tickFormat(ratioLabel)
    .tickSize(3);
  svg.selectAll("g").data([null]).join("g")
    .attr("transform", "translate(15,0)").call(axis)
    .call((g) => g.select(".domain").remove());

  svg.selectAll("text.legend-title").data([null]).join("text")
    .attr("class", "legend-title")
    .attr("transform", `translate(${w - 4},${h / 2}) rotate(-90)`)
    .attr("text-anchor", "middle")
    .text("Observed / expected");
}

// ------------------------------------------------------------- boot
[state.data, state.series] = await Promise.all([loadData(), loadSeries()]);
initControls();
render();
window.addEventListener("resize", () => render());
