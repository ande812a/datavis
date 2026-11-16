// Heatmap renderer for one seriated matrix.
//
// drawMatrix(container, { labels, method, deviation, observed, expected }, opts)
//   The order of labels comes from the AR seriation; each cell is coloured by
//   its pooled directed deviation from expected (row -> column), in doublings.
//   observed / expected are totals over all quarters (tooltip only).
//   opts.color      d3 color scale over log2(observed / expected)
//   opts.caption    text centred under the cells
//   opts.selected   label to highlight (row + column)
//   opts.highlight  label to mark with lines from its labels to its
//                   diagonal cell (the "Highlight country" dropdown)
//   opts.onSelect   (label, axis) => void — axis label clicked; axis "row" | "col"
//   opts.picked     Set of "row|col" connections to outline
//   opts.pairHover  also outline the mirrored cell (col -> row) on hover
//   opts.onPick     ("row|col") => void — cell clicked
//   opts.onPickMany (["row|col", ...]) => void — rectangle dragged

import { ratioLabel } from "./deviation.js";

const LABEL = 24;  // room for the 2-letter codes above and left of the cells
const EDGE = 2;    // keeps the highlight stroke on the last row/column visible
const BELOW = 8;   // page padding under the matrix
const CAPTION = 24; // the caption line under the cells
const BESIDE = 80; // vertical legend + gap to the right of the matrix
const MIN_SIZE = 300;
const tooltip = d3.select("#tooltip");

// ISO region code -> English name (e.g. "DE" -> "Germany"); falls back to
// the code itself for anything the browser doesn't know.
const regionNames = new Intl.DisplayNames(["en"], { type: "region" });
export const countryName = (code) => {
  try { return regionNames.of(code) ?? code; } catch { return code; }
};

function showTooltip(e, html) {
  tooltip.attr("hidden", null).html(html);
  moveTooltip(e);
}
function moveTooltip(e) {
  // flip to the left of the cursor near the right edge of the window
  const node = tooltip.node();
  const left = e.clientX + 12 + node.offsetWidth > innerWidth
    ? e.clientX - 12 - node.offsetWidth : e.clientX + 12;
  tooltip.style("left", `${left}px`).style("top", `${e.clientY + 12}px`);
}

// Side of the largest square of cells that, with its labels, fits both the
// column width (minus the legend) and the window height below the column.
function fitSize(container) {
  const column = container.parentElement;
  const top = column.getBoundingClientRect().top + window.scrollY;
  const width = column.clientWidth - BESIDE - LABEL - EDGE;
  const height = window.innerHeight - top - BELOW - CAPTION - LABEL - EDGE;
  // on short windows (e.g. stacked phone layout) allow scrolling down to
  // the matrix rather than shrinking it below MIN_SIZE; never exceed width
  return Math.floor(Math.min(width, Math.max(MIN_SIZE, height)));
}

const fmtCount = d3.format(",.0f");
const fmtPct = d3.format("+.1f");

const POOLED = { mean: "average over the quarters", sum: "all quarters summed" };

// Directed connection row -> col compared with its expected weight.
function cellTooltip(d, method) {
  if (d.row === d.col) return `<b>${d.row}</b> · ${countryName(d.row)}`;
  const head = `<b>${d.row}</b> → <b>${d.col}</b><br>`;
  // never observed in any quarter: no data, but the expectation still exists
  if (d.dev === null) {
    return `${head}Σ observed no data` +
      (d.expected > 0 ? ` · Σ expected ${fmtCount(d.expected)}` : "");
  }
  const ratio = 2 ** d.dev;
  return head +
    `${fmtPct((ratio - 1) * 100)}% vs expected (${ratioLabel(d.dev)})` +
    ` <span class="muted">${POOLED[method] ?? ""}</span><br>` +
    `Σ observed ${fmtCount(d.observed)} · Σ expected ${fmtCount(d.expected)}`;
}

export function drawMatrix(container, { labels, method, deviation, observed, expected }, opts) {
  const inner = fitSize(container);
  const size = LABEL + inner + EDGE;
  const x = d3.scaleBand(labels, [0, inner]).padding(0.02);

  const cells = labels.flatMap((row, i) =>
    labels.map((col, j) => ({
      row, col, i, j,
      observed: observed[i][j], expected: expected[i][j],
      // grey (no data) on the diagonal and where nothing was ever observed
      dev: i === j || !(observed[i][j] > 0) ? null : deviation[i][j],
    })),
  );

  const svg = d3.select(container).selectAll("svg").data([null]).join("svg")
    .attr("viewBox", `0 0 ${size} ${size + CAPTION}`)
    .attr("width", size).attr("height", size + CAPTION);
  const g = svg.selectAll("g.plot").data([null]).join("g")
    .attr("class", "plot")
    .attr("transform", `translate(${LABEL},${LABEL})`);

  g.selectAll("rect.cell")
    .data(cells, (d) => `${d.row}|${d.col}`)
    .join("rect")
    .attr("class", "cell")
    .attr("x", (d) => x(d.col)).attr("y", (d) => x(d.row))
    .attr("width", x.bandwidth()).attr("height", x.bandwidth())
    .attr("fill", (d) => (d.dev === null ? null : opts.color(d.dev)))
    .classed("self", (d) => d.dev === null)
    .on("mouseenter", (e, d) => {
      if (drag) {
        drag.end = d;
        drawDragBox(g, x, drag);
        return;
      }
      showTooltip(e, cellTooltip(d, method));
      drawCrosshair(g, x, d.row, d.col);
      if (opts.pairHover) drawPairHover(g, x, d);
    })
    .on("mousemove", (e) => { if (!drag) moveTooltip(e); })
    .on("mouseleave", () => {
      tooltip.attr("hidden", true);
      drawCrosshair(g, x, opts.selected, opts.selected);
      drawPairHover(g, x, null);
    })
    // press = start of a click or a drag; release decides which (see below)
    .on("mousedown", (e, d) => {
      if (e.button !== 0) return;
      e.preventDefault(); // no text selection while dragging
      tooltip.attr("hidden", true);
      drag = { start: d, end: d, labels, opts };
      drawDragBox(g, x, drag);
    });

  // outlines on the picked connections that are part of this matrix
  const picked = cells.filter((d) => opts.picked.has(`${d.row}|${d.col}`));
  g.selectAll("rect.picked").data(picked, (d) => `${d.row}|${d.col}`).join("rect")
    .attr("class", "picked")
    .attr("x", (d) => x(d.col)).attr("y", (d) => x(d.row))
    .attr("width", x.bandwidth()).attr("height", x.bandwidth())
    .raise();

  // axis labels (click to pin an economy); every code is always shown, so
  // the font shrinks with the cell size to keep neighbours from overlapping
  const fontSize = Math.min(11, x.step() * 0.9);
  const axisLabels = (cls, attrs) => g.selectAll(`text.${cls}`)
    .data(labels, (d) => d)
    .join("text")
    .attr("class", `axis-label ${cls}`)
    .style("font-size", `${fontSize}px`)
    .classed("active", (d) => d === opts.selected || d === opts.highlight)
    .text((d) => d)
    .on("click", (e, d) => opts.onSelect(d, cls))
    .on("mouseenter", (e, d) => showTooltip(e, `<b>${d}</b> · ${countryName(d)}`))
    .on("mousemove", moveTooltip)
    .on("mouseleave", () => tooltip.attr("hidden", true))
    .call(attrs);

  axisLabels("row", (s) => s
    .attr("text-anchor", "end").attr("dominant-baseline", "middle")
    .attr("x", -4).attr("y", (d) => x(d) + x.bandwidth() / 2));

  axisLabels("col", (s) => s
    .attr("text-anchor", "start").attr("dominant-baseline", "middle")
    .attr("transform", (d) => `translate(${x(d) + x.bandwidth() / 2},-4) rotate(-90)`));

  drawResting(g, x, opts);

  // caption centred under the cells (not under the row labels)
  g.selectAll("text.matrix-caption").data([opts.caption ?? ""]).join("text")
    .attr("class", "matrix-caption")
    .attr("x", inner / 2).attr("y", inner + CAPTION - 6)
    .attr("text-anchor", "middle")
    .style("font-size", null)
    .text((d) => d)
    // shrink the text when the matrix is narrower than the caption
    .each(function () {
      const len = this.getComputedTextLength();
      if (len > inner) {
        const size = parseFloat(getComputedStyle(this).fontSize);
        d3.select(this).style("font-size", `${(size * inner) / len}px`);
      }
    });
}

// ------------------------------------------------------ drag select
// Press on a cell and release on the same cell toggles that connection;
// release on another cell adds every connection in the rectangle between
// the two (the diagonal is skipped).
let drag = null;

function dragKeys({ start, end, labels }) {
  const [r0, r1] = d3.extent([start.i, end.i]);
  const [c0, c1] = d3.extent([start.j, end.j]);
  const keys = [];
  for (let i = r0; i <= r1; i++) {
    for (let j = c0; j <= c1; j++) {
      if (i !== j) keys.push(`${labels[i]}|${labels[j]}`);
    }
  }
  return keys;
}

function drawDragBox(g, x, { start, end }) {
  const [r0, r1] = d3.extent([start.row, end.row].map(x));
  const [c0, c1] = d3.extent([start.col, end.col].map(x));
  g.selectAll("rect.drag-box").data([null]).join("rect")
    .attr("class", "drag-box")
    .attr("x", c0).attr("y", r0)
    .attr("width", c1 - c0 + x.bandwidth()).attr("height", r1 - r0 + x.bandwidth())
    .raise();
}

window.addEventListener("mouseup", () => {
  if (!drag) return;
  const finished = drag;
  drag = null;
  d3.selectAll("rect.drag-box").remove();
  const { start, end, opts } = finished;
  if (start === end) {
    if (start.row !== start.col) opts.onPick(`${start.row}|${start.col}`);
  } else {
    opts.onPickMany(dragKeys(finished));
  }
});

// pairwise mode: outline the hovered cell and its mirror (B -> A), the two
// directions a click would pick
function drawPairHover(g, x, d) {
  const cells = d && d.row !== d.col
    ? [{ row: d.row, col: d.col }, { row: d.col, col: d.row }] : [];
  g.selectAll("rect.pair-hover").data(cells).join("rect")
    .attr("class", "pair-hover")
    .attr("x", (c) => x(c.col)).attr("y", (c) => x(c.row))
    .attr("width", x.bandwidth()).attr("height", x.bandwidth())
    .raise();
}

// Without hover: a selected country gets its full row and column; a
// highlighted one gets its row and column only from the labels in to its
// diagonal cell, an L that points at where the country sits.
// The highlight L has its own rects, so the hover crosshair is drawn on
// top of it rather than replacing it.
function drawResting(g, x, opts) {
  drawCrosshair(g, x, opts.selected, opts.selected);
  const h = opts.highlight && x(opts.highlight) !== undefined ? opts.highlight : null;
  drawCrosshair(g, x, h, h, true, "highlight-l");
}

function drawCrosshair(g, x, row, col, toDiagonal = false, cls = "crosshair") {
  const full = x.range()[1];
  const data = row ? [
    { x: 0, y: x(row), w: toDiagonal ? x(col) + x.bandwidth() : full, h: x.bandwidth() },
    { x: x(col), y: 0, w: x.bandwidth(), h: toDiagonal ? x(row) + x.bandwidth() : full },
  ] : [];
  g.selectAll(`rect.${cls}`).data(data).join("rect")
    .attr("class", cls)
    .attr("x", (d) => d.x).attr("y", (d) => d.y)
    .attr("width", (d) => d.w).attr("height", (d) => d.h);
}
