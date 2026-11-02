// Horizon charts: one row per directed connection, one point per quarter.
// The value is log2(observed / expected) in doublings: red above expected,
// blue below, both folded above the axis with darker bands stacked on
// lighter ones. The bands follow the matrix colour range: each side is split
// into three equal bands (in doublings) from 1x to its limit, and values
// beyond the limit fill the darkest band. Each selected pair (A, B) gives two rows, A -> B over
// B -> A, with a gap between pairs. Quarters without data (value null) are
// grey.
//
// drawHorizon(container, pairs, periods, opts)
//   pairs    [{ key, a, b, ab: Series, ba: Series }]
//            Series = { key, src, dst, values: [doublings | null], observed, expected }
//   periods  ["2020 Q1", ...]
//   opts.axis       element for the year axis (kept at the panel bottom)
//   opts.range      { lo, hi }: colour limits in doublings (lo < 0 < hi)
//   opts.onRemove   (pair key) => void
//   opts.countryName (code) => string
//
// drawHorizonKey(container, range)

import { POS, NEG, ratioLabel } from "./deviation.js";

const BANDS = 3;
const ROW_H = 22;
const ROW_GAP = 1;
const PAIR_GAP = 8;
const LABEL_W = 64;
const AXIS_H = 20;

const tooltip = d3.select("#tooltip");
const fmtCount = d3.format(",.0f");
const fmtPct = d3.format("+.0f");

// Band b (0-based) of a side fills up at (b + 1) / BANDS of its limit; the
// key labels each band with that ratio, the last one as "≥ limit".
const bandLabel = (limit, b) => `${b === BANDS - 1 ? (limit > 0 ? "≥" : "≤") : ""}` +
  ratioLabel((limit * (b + 1)) / BANDS);

// key: red bands above expected, blue bands below, grey no data
export function drawHorizonKey(container, { lo, hi }) {
  const groups = [
    { label: "above expected", items: POS.map((c, b) => ({ c, t: bandLabel(hi, b) })) },
    { label: "below expected", items: NEG.map((c, b) => ({ c, t: bandLabel(lo, b) })) },
    { label: "", items: [{ c: "var(--self)", t: "no data" }] },
  ];
  const key = d3.select(container).selectAll("div.hkey").data([null]).join("div")
    .attr("class", "hkey");
  const group = key.selectAll("span.hkey-group").data(groups).join("span")
    .attr("class", "hkey-group");
  group.selectAll("em").data((g) => [g]).join("em").text((g) => g.label);
  const item = group.selectAll("span.hkey-item").data((g) => g.items).join("span")
    .attr("class", "hkey-item");
  item.selectAll("i").data((d) => [d]).join("i").style("background", (d) => d.c);
  item.selectAll("b").data((d) => [d]).join("b").text((d) => d.t);
}

export function drawHorizon(container, pairs, periods, opts) {
  const series = pairs.flatMap((p, pi) => [p.ab, p.ba].map((s, si) => ({
    ...s, pair: p.key, y: (pi * 2 + si) * ROW_H + pi * PAIR_GAP,
  })));
  const plotH = pairs.length * (2 * ROW_H + PAIR_GAP) - PAIR_GAP;
  const width = container.clientWidth;
  const plotW = Math.max(120, width - LABEL_W);
  const height = plotH;

  const x = d3.scaleLinear([0, periods.length - 1], [0, plotW]);
  const y = d3.scaleLinear([0, 1], [ROW_H - ROW_GAP, 0]);

  const svg = d3.select(container).selectAll("svg").data([null]).join("svg")
    .attr("width", width).attr("height", height);

  const rows = svg.selectAll("g.hrow").data(series, (d) => d.key).join("g")
    .attr("class", "hrow")
    .attr("transform", (d) => `translate(0,${d.y})`);

  // label "A → B"; click removes the pair (both directions)
  rows.selectAll("text.hlabel").data((d) => [d]).join("text")
    .attr("class", "hlabel")
    .attr("x", 0).attr("y", ROW_H / 2).attr("dominant-baseline", "middle")
    .text((d) => `${d.src} → ${d.dst}`)
    .on("mouseenter", (e, d) => showTip(e,
      `<b>${opts.countryName(d.src)} → ${opts.countryName(d.dst)}</b><br>` +
      '<span class="muted">click to remove this pair</span>'))
    .on("mousemove", moveTip)
    .on("mouseleave", hideTip)
    .on("click", (e, d) => { hideTip(); opts.onRemove(d.pair); });

  const plot = rows.selectAll("g.hplot").data((d) => [d]).join("g")
    .attr("class", "hplot")
    .attr("transform", `translate(${LABEL_W},0)`);

  // one area per band and sign: v is scaled so its side's limit is BANDS;
  // band b shows the part of that in [b, b+1]
  const { lo, hi } = opts.range;
  const layers = (d) => [
    ...d3.range(BANDS).map((b) => ({ d, b, sign: 1, fill: POS[b] })),
    ...d3.range(BANDS).map((b) => ({ d, b, sign: -1, fill: NEG[b] })),
  ];
  const area = (b, sign) => d3.area()
    .defined((v) => v !== null)
    .x((v, i) => x(i))
    .y0(y(0))
    .y1((v) => y(Math.max(0, Math.min(1, (v / (sign > 0 ? hi : lo)) * BANDS - b))))
    .curve(d3.curveMonotoneX);

  // grey block over each quarter without data, half a step either side
  const missing = (d) => d.values.flatMap((v, i) => (v === null ? [i] : []));
  plot.selectAll("rect.hmissing").data(missing).join("rect")
    .attr("class", "hmissing")
    .attr("x", (i) => Math.max(0, x(i - 0.5)))
    .attr("width", (i) => Math.min(plotW, x(i + 0.5)) - Math.max(0, x(i - 0.5)))
    .attr("height", ROW_H - ROW_GAP);

  plot.selectAll("path.hband").data(layers).join("path")
    .attr("class", "hband")
    .attr("fill", (l) => l.fill)
    .attr("d", (l) => area(l.b, l.sign)(l.d.values));

  // hover: vertical guide through all rows + tooltip for the hovered row
  const guide = svg.selectAll("line.hguide").data([null]).join("line")
    .attr("class", "hguide").attr("y1", 0).attr("y2", plotH)
    .attr("visibility", "hidden");

  plot.selectAll("rect.hhit").data((d) => [d]).join("rect")
    .attr("class", "hhit").attr("width", plotW).attr("height", ROW_H)
    .on("mousemove", (e, d) => {
      const [mx] = d3.pointer(e);
      const i = Math.max(0, Math.min(periods.length - 1, Math.round(x.invert(mx))));
      const gx = LABEL_W + x(i);
      guide.attr("x1", gx).attr("x2", gx).attr("visibility", "visible");
      showTip(e, seriesTip(d, i, periods));
    })
    .on("mouseleave", () => { guide.attr("visibility", "hidden"); hideTip(); });

  // shared time axis: one tick per year, in its own (sticky) element
  const years = periods.map((p, i) => ({ p, i })).filter((d) => d.p.endsWith("Q1"));
  d3.select(opts.axis).selectAll("svg").data([null]).join("svg")
    .attr("width", width).attr("height", AXIS_H)
    .selectAll("g.haxis").data([null]).join("g")
    .attr("class", "haxis")
    .attr("transform", `translate(${LABEL_W},2)`)
    .call(d3.axisBottom(x)
      .tickValues(years.map((d) => d.i))
      .tickFormat((i) => periods[i].slice(0, 4))
      .tickSize(3))
    .call((g) => g.select(".domain").remove());
}

function seriesTip(d, i, periods) {
  const obs = d.observed[i], exp = d.expected[i];
  const head = `<b>${d.src} → ${d.dst}</b> · ${periods[i]}<br>`;
  if (d.values[i] === null) return `${head}no data`;
  return head +
    `${fmtPct((obs / exp - 1) * 100)}% vs expected (${(obs / exp).toFixed(2)}×)<br>` +
    `observed ${fmtCount(obs)} · expected ${fmtCount(exp)}`;
}

function showTip(e, html) { tooltip.attr("hidden", null).html(html); moveTip(e); }
function moveTip(e) {
  // flip to the left of the cursor near the right edge of the window
  const node = tooltip.node();
  const left = e.clientX + 12 + node.offsetWidth > innerWidth
    ? e.clientX - 12 - node.offsetWidth : e.clientX + 12;
  tooltip.style("left", `${left}px`).style("top", `${e.clientY + 12}px`);
}
function hideTip() { tooltip.attr("hidden", true); }
