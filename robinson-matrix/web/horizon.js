// Horizon charts: one row per selected country pair (A, B), one point per
// quarter. The value is how much more A -> B deviates from its expected
// weight than B -> A does, in doublings:
//   log2(A -> B observed / expected) - log2(B -> A observed / expected)
// Red when the pair leans A -> B, blue when it leans B -> A; both are folded
// above the axis, darker bands stacked on lighter ones.
//
// drawHorizon(container, pairs, periods, opts)
//   pairs    [{ key, a, b, values: [doublings | null], ab: Series, ba: Series }]
//            Series = { values, observed, expected } for one direction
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

// key: blue (leans B -> A) on the left, red (leans A -> B) on the right
export function drawHorizonKey(container) {
  const steps = ["2×", "4×", "≥8×"];
  const groups = [
    { label: "B → A stronger", items: NEG.map((c, i) => ({ c, t: steps[i] })) },
    { label: "A → B stronger", items: POS.map((c, i) => ({ c, t: steps[i] })) },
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
  const width = container.clientWidth;
  const plotW = Math.max(120, width - LABEL_W);
  const height = pairs.length * ROW_H + AXIS_H;

  const x = d3.scaleLinear([0, periods.length - 1], [0, plotW]);
  const y = d3.scaleLinear([0, 1], [ROW_H - ROW_GAP, 0]);

  const svg = d3.select(container).selectAll("svg").data([null]).join("svg")
    .attr("width", width).attr("height", height);

  const rows = svg.selectAll("g.hrow").data(pairs, (d) => d.key).join("g")
    .attr("class", "hrow")
    .attr("transform", (d, i) => `translate(0,${i * ROW_H})`);

  // label "A ⇄ B" (A = red side); click to remove the pair
  rows.selectAll("text.hlabel").data((d) => [d]).join("text")
    .attr("class", "hlabel")
    .attr("x", 0).attr("y", ROW_H / 2).attr("dominant-baseline", "middle")
    .text((d) => `${d.a} ⇄ ${d.b}`)
    .on("mouseenter", (e, d) => showTip(e,
      `<b>${opts.countryName(d.a)} ⇄ ${opts.countryName(d.b)}</b><br>` +
      `red: ${d.a} → ${d.b} stronger · blue: ${d.b} → ${d.a} stronger<br>` +
      '<span class="muted">click to remove</span>'))
    .on("mousemove", moveTip)
    .on("mouseleave", hideTip)
    .on("click", (e, d) => { hideTip(); opts.onRemove(d.key); });

  const plot = rows.selectAll("g.hplot").data((d) => [d]).join("g")
    .attr("class", "hplot")
    .attr("transform", `translate(${LABEL_W},0)`);

  // one area per band and sign: band b shows the part of |v| in [b, b+1]
  const layers = (d) => [
    ...d3.range(BANDS).map((b) => ({ d, b, sign: 1, fill: POS[b] })),
    ...d3.range(BANDS).map((b) => ({ d, b, sign: -1, fill: NEG[b] })),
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
    .attr("class", "hguide").attr("y1", 0).attr("y2", pairs.length * ROW_H)
    .attr("visibility", "hidden");

  plot.selectAll("rect.hhit").data((d) => [d]).join("rect")
    .attr("class", "hhit").attr("width", plotW).attr("height", ROW_H)
    .on("mousemove", (e, d) => {
      const [mx] = d3.pointer(e);
      const i = Math.max(0, Math.min(periods.length - 1, Math.round(x.invert(mx))));
      const gx = LABEL_W + x(i);
      guide.attr("x1", gx).attr("x2", gx).attr("visibility", "visible");
      showTip(e, pairTip(d, i, periods));
    })
    .on("mouseleave", () => { guide.attr("visibility", "hidden"); hideTip(); });

  // shared time axis: one tick per year
  const years = periods.map((p, i) => ({ p, i })).filter((d) => d.p.endsWith("Q1"));
  svg.selectAll("g.haxis").data([null]).join("g")
    .attr("class", "haxis")
    .attr("transform", `translate(${LABEL_W},${pairs.length * ROW_H + 2})`)
    .call(d3.axisBottom(x)
      .tickValues(years.map((d) => d.i))
      .tickFormat((i) => periods[i].slice(0, 4))
      .tickSize(3))
    .call((g) => g.select(".domain").remove());
}

function directionLine(src, dst, s, i) {
  const obs = s.observed[i], exp = s.expected[i];
  if (!(exp > 0)) return `${src} → ${dst}: no data`;
  return `${src} → ${dst}: ${fmtPct((obs / exp - 1) * 100)}% vs expected ` +
    `(${fmtCount(obs)} / ${fmtCount(exp)})`;
}

function pairTip(d, i, periods) {
  const v = d.values[i];
  const lean = v === null ? "no data this quarter"
    : Math.abs(v) < 0.05 ? "balanced"
    : `leans ${v > 0 ? `${d.a} → ${d.b}` : `${d.b} → ${d.a}`} by ${(2 ** Math.abs(v)).toFixed(2)}×`;
  return `<b>${d.a} ⇄ ${d.b}</b> · ${periods[i]}<br>${lean}<br>` +
    `${directionLine(d.a, d.b, d.ab, i)}<br>${directionLine(d.b, d.a, d.ba, i)}`;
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
