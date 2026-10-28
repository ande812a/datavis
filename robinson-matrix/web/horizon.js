// Horizon charts: one row per selected connection (A -> B), one point per
// quarter. The value is log2(observed / expected): each band is a doubling,
// red above expected and blue below, darker bands stacked on lighter ones.
//
// drawHorizon(container, series, periods, opts)
//   series   [{ key, src, dst, values: [log2 ratio | null], observed, expected }]
//   periods  ["2020 Q1", ...]
//   opts.onRemove   (key) => void
//   opts.countryName (code) => string

import { POS, NEG, MAX_DOUBLINGS } from "./deviation.js";

const BANDS = MAX_DOUBLINGS;
const ROW_H = 26;
const ROW_GAP = 1;
const LABEL_W = 64;
const AXIS_H = 20;

const tooltip = d3.select("#tooltip");
const fmtCount = d3.format(",.0f");
const fmtPct = d3.format("+.0f");

const bandColors = () => ({ pos: POS, neg: NEG });

export function drawHorizonKey(container) {
  const { pos, neg } = bandColors();
  const items = [
    ...neg.map((c, i) => ({ c, t: ["½×", "¼×", "≤⅛×"][i] })).reverse(),
    ...pos.map((c, i) => ({ c, t: ["2×", "4×", "≥8×"][i] })),
  ];
  const key = d3.select(container).selectAll("div.hkey").data([null]).join("div")
    .attr("class", "hkey");
  const item = key.selectAll("span.hkey-item").data(items).join("span")
    .attr("class", "hkey-item");
  item.selectAll("i").data((d) => [d]).join("i").style("background", (d) => d.c);
  item.selectAll("b").data((d) => [d]).join("b").text((d) => d.t);
}

export function drawHorizon(container, series, periods, opts) {
  const { pos, neg } = bandColors();
  const width = container.clientWidth;
  const plotW = Math.max(120, width - LABEL_W);
  const height = series.length * ROW_H + AXIS_H;

  const x = d3.scaleLinear([0, periods.length - 1], [0, plotW]);
  const y = d3.scaleLinear([0, 1], [ROW_H - ROW_GAP, 0]);

  const svg = d3.select(container).selectAll("svg").data([null]).join("svg")
    .attr("width", width).attr("height", height);

  const rows = svg.selectAll("g.hrow").data(series, (d) => d.key).join("g")
    .attr("class", "hrow")
    .attr("transform", (d, i) => `translate(0,${i * ROW_H})`);

  // label: "A → B", click to remove from the selection
  rows.selectAll("text.hlabel").data((d) => [d]).join("text")
    .attr("class", "hlabel")
    .attr("x", 0).attr("y", ROW_H / 2).attr("dominant-baseline", "middle")
    .text((d) => `${d.src} → ${d.dst}`)
    .on("mouseenter", (e, d) => showTip(e,
      `${opts.countryName(d.src)} → ${opts.countryName(d.dst)}<br><span class="muted">click to remove</span>`))
    .on("mousemove", moveTip)
    .on("mouseleave", hideTip)
    .on("click", (e, d) => { hideTip(); opts.onRemove(d.key); });

  const plot = rows.selectAll("g.hplot").data((d) => [d]).join("g")
    .attr("class", "hplot")
    .attr("transform", `translate(${LABEL_W},0)`);

  // one area per band and sign: band b shows the part of |v| in [b, b+1]
  const layers = (d) => [
    ...d3.range(BANDS).map((b) => ({ d, b, sign: 1, fill: pos[b] })),
    ...d3.range(BANDS).map((b) => ({ d, b, sign: -1, fill: neg[b] })),
  ];
  const area = (b, sign) => d3.area()
    .defined((v) => v !== null)
    .x((v, i) => x(i))
    .y0(y(0))
    .y1((v) => y(Math.max(0, Math.min(1, sign * v - b))))
    .curve(d3.curveMonotoneX);

  plot.selectAll("path.hband").data(layers).join("path")
    .attr("class", "hband")
    .attr("fill", (l) => l.fill)
    .attr("d", (l) => area(l.b, l.sign)(l.d.values));

  // hover: vertical guide through all rows + tooltip for the hovered row
  const guide = svg.selectAll("line.hguide").data([null]).join("line")
    .attr("class", "hguide").attr("y1", 0).attr("y2", series.length * ROW_H)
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

  // shared time axis: one tick per year
  const years = periods.map((p, i) => ({ p, i })).filter((d) => d.p.endsWith("Q1"));
  svg.selectAll("g.haxis").data([null]).join("g")
    .attr("class", "haxis")
    .attr("transform", `translate(${LABEL_W},${series.length * ROW_H + 2})`)
    .call(d3.axisBottom(x)
      .tickValues(years.map((d) => d.i))
      .tickFormat((i) => periods[i].slice(0, 4))
      .tickSize(3))
    .call((g) => g.select(".domain").remove());
}

function seriesTip(d, i, periods) {
  const obs = d.observed[i], exp = d.expected[i];
  const head = `<b>${d.src} → ${d.dst}</b> · ${periods[i]}<br>`;
  if (d.values[i] === null) return `${head}no data this quarter`;
  const ratio = obs / exp;
  return `${head}${fmtPct((ratio - 1) * 100)}% vs expected (${ratio.toFixed(2)}×)<br>` +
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
