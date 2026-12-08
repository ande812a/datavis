// Horizon charts: one row per directed connection, one point per quarter.
// The value is log2(observed / expected) in doublings: red above expected,
// blue below, both folded above the axis with darker bands stacked on
// lighter ones. The bands follow the matrix colour range: each side is split
// into three equal bands (in doublings) from 1x to its limit, and values
// beyond the limit fill the darkest band. Rows come in groups: a pairwise
// selection (A, B) is one group of two rows, A -> B over B -> A; a single
// selection is a group of one row. Groups are separated by a gap. Quarters without data (value null) are
// grey.
//
// drawHorizon(container, groups, periods, opts)
//   groups   [{ key, rows: [Series, ...] }]
//            Series = { key, src, dst, values: [doublings | null], observed, expected }
//   periods  ["2020 Q1", ...]
//   opts.axis       element for the year axis (kept at the panel bottom)
//   opts.range      { lo, hi }: colour limits in doublings (lo < 0 < hi)
//   opts.onRemove   (group key) => void
//   opts.isFresh    (group) => bool — newly picked in the matrix: a light
//                   blue dot left of its label until the row is hovered
//   opts.onSeen     (group) => void — a fresh group's row was hovered
//   opts.countryName (code) => string
//
// drawHorizonKey(container, range)

import { POS, NEG, ratioLabel } from "./deviation.js";

const BANDS = 3;
const ROW_H = 11;
const ROW_GAP = 1;
const PAIR_GAP = 8;
const SINGLE_GAP = 3;
const LABEL_W = 64;
const DOT_R = 2.5;   // "new" dot, left of the label
const DOT_W = 8;     // room for the dot before the label text
const AXIS_H = 20;

const tooltip = d3.select("#tooltip");
const fmtCount = d3.format(",.0f");
const fmtPct = d3.format("+.0f");

// Band b (0-based) of a side is full at (b + 1) / BANDS of its limit.
const bandEdge = (limit, b) => ratioLabel((limit * (b + 1)) / BANDS);

// key: one diverging scale, darkest blue (left) to darkest red (right),
// with 1x in the middle; each label sits on the boundary between two bands.
// Laid out like a horizon row: "no data" in the label column, the bar over
// the plot area, so the key lines up with the charts below it.
export function drawHorizonKey(container, { lo, hi }) {
  // the saturation limits are written inside the darkest blue and red
  // blocks; the inner band edges (and 1x) are labelled under the bar
  const swatches = [...[...NEG].reverse(), ...POS].map((c, i, all) => ({
    c,
    t: i === 0 ? `≤${bandEdge(lo, BANDS - 1)}`
      : i === all.length - 1 ? `≥${bandEdge(hi, BANDS - 1)}` : "",
  }));
  const inner = [
    ...d3.range(BANDS - 2, -1, -1).map((b) => bandEdge(lo, b)),
    "1×",
    ...d3.range(0, BANDS - 1).map((b) => bandEdge(hi, b)),
  ].map((t, i) => ({ t, at: ((i + 1) / (2 * BANDS)) * 100 }));

  const key = d3.select(container).selectAll("div.hkey").data([null]).join("div")
    .attr("class", "hkey")
    .style("grid-template-columns", `${LABEL_W}px 1fr`);

  // "no data": a grey block level with the bar, its label level with the ticks
  const none = key.selectAll("span.hkey-item").data([null]).join("span")
    .attr("class", "hkey-item");
  none.selectAll("i").data([null]).join("i").style("background", "var(--self)");
  none.selectAll("b").data([null]).join("b").text("no data");

  const scale = key.selectAll("div.hkey-scale").data([null]).join("div")
    .attr("class", "hkey-scale");
  scale.selectAll("div.hkey-bar").data([null]).join("div")
    .attr("class", "hkey-bar")
    .selectAll("i").data(swatches).join("i")
    .style("background", (d) => d.c)
    .text((d) => d.t);
  scale.selectAll("span.hkey-tick").data(inner).join("span")
    .attr("class", "hkey-tick")
    .classed("mid", (d) => d.t === "1×")
    .style("left", (d) => `${d.at}%`)
    .text((d) => d.t);
  scale.selectAll("div.hkey-sides").data([null]).join("div")
    .attr("class", "hkey-sides")
    .selectAll("span").data(["below expected", "above expected"]).join("span")
    .text((d) => d);
}

export function drawHorizon(container, groups, periods, opts) {
  // stack the groups top to bottom; pairs get a wider gap than single rows
  let top = 0;
  const series = groups.flatMap((g) => {
    const fresh = opts.isFresh?.(g) ?? false;
    const rows = g.rows.map((s, si) => ({
      ...s, group: g.key, inPair: g.rows.length > 1, y: top + si * ROW_H,
      // one dot per group, centred on its rows, drawn with the first row
      dot: fresh && si === 0 ? (g.rows.length * ROW_H - ROW_GAP) / 2 : null,
      seen: () => { if (fresh) opts.onSeen(g); },
    }));
    top += g.rows.length * ROW_H + (g.rows.length > 1 ? PAIR_GAP : SINGLE_GAP);
    return rows;
  });
  const lastGap = groups.length && groups.at(-1).rows.length > 1 ? PAIR_GAP : SINGLE_GAP;
  const plotH = Math.max(0, top - lastGap);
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

  // label "A → B"; click removes its group (both directions of a pair)
  rows.selectAll("text.hlabel").data((d) => [d]).join("text")
    .attr("class", "hlabel")
    .attr("x", DOT_W).attr("y", ROW_H / 2).attr("dominant-baseline", "middle")
    .text((d) => `${d.src} → ${d.dst}`)
    .on("mouseenter", (e, d) => {
      markSeen(svg, d);
      showTip(e,
        `<b>${opts.countryName(d.src)} → ${opts.countryName(d.dst)}</b><br>` +
        `<span class="muted">click to remove this ${d.inPair ? "pair" : "connection"}</span>`);
    })
    .on("mousemove", moveTip)
    .on("mouseleave", hideTip)
    .on("click", (e, d) => { hideTip(); opts.onRemove(d.group); });

  // "new" dot: newly picked in the matrix, gone once the row is hovered
  rows.selectAll("circle.hnew").data((d) => (d.dot === null ? [] : [d])).join("circle")
    .attr("class", "hnew")
    .attr("cx", DOT_R + 0.5).attr("cy", (d) => d.dot).attr("r", DOT_R);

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
    .attr("visibility", "hidden")
    .raise(); // rows added since the last draw would otherwise cover it

  plot.selectAll("rect.hhit").data((d) => [d]).join("rect")
    .attr("class", "hhit").attr("width", plotW).attr("height", ROW_H)
    .on("mouseenter", (e, d) => markSeen(svg, d))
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

// drop the group's dot without redrawing the panel
function markSeen(svg, d) {
  d.seen();
  svg.selectAll("circle.hnew").filter((r) => r.group === d.group).remove();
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
