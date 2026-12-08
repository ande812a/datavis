// Visualizing GitHub Collaborations — entry point.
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
  tail: 0.05,        // matrix colour range: percentiles tail .. 1 - tail
  hTail: 0.01,       // horizon colour range, over the quarters shown
  selected: null,    // pinned economy label
  selectedAxis: "row", // where it was clicked: "row" (outgoing) | "col" (incoming)
  highlight: null,   // dropdown country: marked in the matrix, nothing picked
  picked: [],        // selected connections "A|B", in click order
  fresh: new Set(),  // picked from the matrix cells and not yet looked at in
                     // the horizon panel: marked with a dot there for
                     // FRESH_MS or until the row is hovered
  mode: "pair",      // "pair": a pick shows both directions; "single": only A -> B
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

// --------------------------------------------------------- controls
function initControls() {
  const ks = [...new Set(state.data.matrices.map((m) => m.k))].sort((a, b) => a - b);
  state.k = ks.includes(100) ? 100 : ks.at(-1);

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

  // only marks the country in the matrix; "" (None) removes the mark
  d3.select("#country-select").on("change", (e) => {
    state.highlight = e.target.value || null;
    render();
  });

  d3.selectAll("#range-toggle button").on("click", (e) => {
    state.tail = +e.currentTarget.dataset.tail;
    render();
  });

  d3.selectAll("#mode-toggle button").on("click", (e) => {
    state.mode = e.currentTarget.dataset.mode;
    render();
  });

  d3.selectAll("#hrange-toggle button").on("click", (e) => {
    state.hTail = +e.currentTarget.dataset.tail;
    render();
  });

  d3.selectAll("#method-toggle button").on("click", (e) => {
    state.method = e.currentTarget.dataset.method;
    render();
  });

  d3.select("#clear-picked").on("click", () => {
    state.picked = [];
    state.fresh.clear();
    state.selected = null;
    render();
  });
}

// Clicking a country code pins its row and column and picks its connection
// with every other economy in the matrix: a row label picks the outgoing
// ones (country -> other), a column label the incoming ones (other ->
// country). In pairwise mode both directions show anyway, with the picked
// direction on top; in single mode only the picked direction shows.
// Clicking the same label again clears the selection.
function selectCountry(label, labels, axis = state.selectedAxis) {
  if (state.selected === label && state.selectedAxis === axis) {
    state.selected = null;
    state.picked = [];
  } else {
    state.selected = label;
    state.selectedAxis = axis;
    state.picked = labels.filter((o) => o !== label)
      .map((o) => (axis === "col" ? `${o}|${label}` : `${label}|${o}`));
  }
  // the whole list is replaced, so every row would be new: no dots
  state.fresh.clear();
  render();
}

function togglePicked(key) {
  if (state.picked.includes(key)) {
    state.picked = state.picked.filter((k) => k !== key);
    state.fresh.delete(key);
  } else {
    state.picked = [...state.picked, key];
    markFresh([key]);
  }
  render();
}

function addPicked(keys) {
  const added = keys.filter((k) => !state.picked.includes(k));
  state.picked = [...state.picked, ...added];
  markFresh(added);
  render();
}

// newly picked connections get a dot for FRESH_MS
const FRESH_MS = 30000;
function markFresh(keys) {
  keys.forEach((k) => state.fresh.add(k));
  setTimeout(() => {
    keys.forEach((k) => state.fresh.delete(k));
    fadeStaleDots();
  }, FRESH_MS);
}

// fade out the dots of groups with no fresh row left, without a redraw
function fadeStaleDots() {
  d3.selectAll("#horizon circle.hnew")
    .filter((d) => !(d.inPair ? [d.key, `${d.dst}|${d.src}`] : [d.key]).some((k) => state.fresh.has(k)))
    .transition().duration(400).attr("opacity", 0).remove();
}

// the group's rows have been hovered: drop its "new" dot
function seenGroup(group) {
  for (const r of group.rows) state.fresh.delete(r.key);
}

// The picked connections as horizon groups.
//   pair mode:   one group per country pair, with both directions as rows
//                (A -> B over B -> A; A is the source of the first pick)
//   single mode: one group per picked direction, with just that row
// Sorted by the mean over all quarters (both directions for a pair),
// highest first, with missing quarters counted as 1/8x as in the pooled
// mean (otherwise connections reported only in their rare high quarters
// rise to the top); groups without any data go last.
function pickedGroups() {
  const groups = new Map();
  for (const key of state.picked) {
    const [src, dst] = key.split("|");
    if (state.mode === "single") {
      if (!groups.has(key)) groups.set(key, { key, rows: [connectionSeries(key)] });
      continue;
    }
    const id = [src, dst].sort().join("|");
    if (groups.has(id)) continue;
    groups.set(id, {
      key: id,
      rows: [connectionSeries(`${src}|${dst}`), connectionSeries(`${dst}|${src}`)],
    });
  }
  const score = (g) => {
    const values = g.rows.flatMap((r) => r.values);
    return values.every((v) => v === null) ? -Infinity
      : d3.mean(values, (v) => v ?? -MAX_DOUBLINGS);
  };
  return d3.sort(groups.values(), (g) => -score(g));
}

// a pair's key is "A|B" sorted, so remove both directions; a single
// connection removes only itself
function removeGroup(id) {
  const [x, y] = id.split("|");
  state.fresh.delete(`${x}|${y}`);
  state.fresh.delete(`${y}|${x}`);
  state.picked = state.mode === "single"
    ? state.picked.filter((k) => k !== id)
    : state.picked.filter((k) => k !== `${x}|${y}` && k !== `${y}|${x}`);
  render();
}

// ---------------------------------------------------------- horizon
// The horizon colour range takes its percentiles from the quarters that are
// actually drawn: every row in the panel, quarters with data only. So the
// bands always spread over the selected connections, and the range changes
// as connections are picked or removed.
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
  const focus = state.selected;
  d3.select("#horizon-title").text(
    !focus ? "Selected connections"
      : `${countryName(focus)} (${focus}) · ` + (state.mode === "pair" ? "all connections"
        : state.selectedAxis === "col" ? "incoming connections" : "outgoing connections"),
  );
  d3.select("#horizon-sub").text(
    `Each quarter vs its expected weight · ${state.series.periods[0]} – ${state.series.periods.at(-1)}`,
  );
  d3.selectAll("#hrange-toggle button")
    .attr("aria-pressed", (d, i, nodes) => String(+nodes[i].dataset.tail === state.hTail));
  const groups = pickedGroups();
  const shown = groups.flatMap((g) => g.rows.flatMap((r) => r.values)).filter((v) => v !== null);
  let [lo, , hi] = deviationScale(shown, state.hTail).domain();
  // a side with (almost) nothing on it, e.g. a selection that is above
  // expected in every quarter, mirrors the other side instead of shrinking
  // to "1/1x"
  const MIN_SIDE = 0.15; // doublings, about 1.1x
  if (lo > -MIN_SIDE && hi > MIN_SIDE) lo = -hi;
  else if (hi < MIN_SIDE && lo < -MIN_SIDE) hi = -lo;
  else if (hi < MIN_SIDE && lo > -MIN_SIDE) [lo, hi] = [-1, 1];
  drawHorizonKey(document.getElementById("horizon-key"), { lo, hi });
  drawHorizon(body, groups, state.series.periods, {
    axis: document.getElementById("horizon-axis"),
    countryName,
    range: { lo, hi },
    onRemove: removeGroup,
    isFresh: (g) => g.rows.some((r) => state.fresh.has(r.key)),
    onSeen: seenGroup,
  });
}

// ----------------------------------------------------------- render
function render() {
  const entry = currentEntry();

  const periods = state.data.periods;
  d3.selectAll("#mode-toggle button")
    .attr("aria-pressed", (d, i, nodes) => String(nodes[i].dataset.mode === state.mode));
  d3.select("#mode-hint").text(state.mode === "pair"
    ? "A click shows both directions."
    : "A click shows only the clicked direction.");
  d3.select("#method-hint").text(state.method === "sum"
    ? "Total observed ÷ total expected; busy quarters weigh more."
    : "Average of the quarterly ratios; every quarter counts equally.");
  d3.selectAll("#method-toggle button")
    .attr("aria-pressed", (d, i, nodes) => String(nodes[i].dataset.method === state.method));
  d3.selectAll("#range-toggle button")
    .attr("aria-pressed", (d, i, nodes) => String(+nodes[i].dataset.tail === state.tail));

  // colour range from this matrix's observed connections
  const values = entry.deviation.flatMap((row, i) =>
    row.filter((v, j) => i !== j && v !== null && entry.observed[i][j] > 0));
  const color = deviationScale(values, state.tail);

  // country options: the economies in this matrix, by name
  const options = [null, ...d3.sort(entry.labels, (c) => countryName(c))];
  d3.select("#country-select").selectAll("option").data(options).join("option")
    .attr("value", (c) => c ?? "")
    .text((c) => (c ? `${countryName(c)} (${c})` : "None"));
  if (!entry.labels.includes(state.highlight)) state.highlight = null;
  d3.select("#country-select").property("value", state.highlight ?? "");

  // the panel goes first: it changes how much width the matrix gets
  renderHorizon();
  drawMatrix(document.getElementById("matrix"), entry, {
    color,
    caption: `${state.method === "sum" ? "Sum" : "Mean"} of quarters between ${periods[0]} – ${periods.at(-1)}`,
    selected: state.selected,
    highlight: state.highlight,
    onSelect: (label, axis) => selectCountry(label, entry.labels, axis),
    pairHover: state.mode === "pair",
    // pair mode shows both directions in the horizon panel, so outline both
    picked: new Set(state.mode === "single" ? state.picked
      : state.picked.flatMap((k) => [k, k.split("|").reverse().join("|")])),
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
  const w = 76, barH = 240, barX = w - 14, h = barH + 26;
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
    .attr("x", barX).attr("y", 6).attr("width", 10).attr("height", barH - 12)
    .attr("rx", 3).attr("fill", "url(#legend-grad)");

  // ends (labelled as bounds), then powers of two that keep their distance
  const ticks = [{ v: hi, t: `≥${ratioLabel(hi)}` }, { v: lo, t: `≤${ratioLabel(lo)}` }];
  for (const r of TICK_RATIOS) {
    const v = Math.log2(r);
    if (v > lo && v < hi && ticks.every((k) => Math.abs(y(k.v) - y(v)) >= MIN_TICK_GAP)) {
      ticks.push({ v, t: ratioLabel(v) });
    }
  }
  const axis = d3.axisLeft(y)
    .tickValues(ticks.map((k) => k.v))
    .tickFormat((v) => ticks.find((k) => k.v === v).t)
    .tickSize(3);
  svg.selectAll("g.legend-axis").data([null]).join("g")
    .attr("class", "legend-axis")
    .attr("transform", `translate(${barX - 1},0)`).call(axis)
    .call((g) => g.select(".domain").remove());

  svg.selectAll("text.legend-title").data([null]).join("text")
    .attr("class", "legend-title")
    .attr("transform", `translate(10,${barH / 2}) rotate(-90)`)
    .attr("text-anchor", "middle")
    .text("Collaboration vs. expected");

  // same grey as the no-data cells
  svg.selectAll("rect.cell.self").data([null]).join("rect")
    .attr("class", "cell self")
    .attr("x", barX).attr("y", barH + 4).attr("width", 10).attr("height", 10).attr("rx", 2);
  svg.selectAll("text.legend-nodata").data([null]).join("text")
    .attr("class", "legend-nodata")
    .attr("x", barX - 6).attr("y", barH + 9).attr("dominant-baseline", "middle")
    .attr("text-anchor", "end")
    .text("no data");
}

// ------------------------------------------------------------- boot
[state.data, state.series] = await Promise.all([loadData(), loadSeries()]);
initControls();
render();
window.addEventListener("resize", () => render());
