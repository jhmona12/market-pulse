const day = 86_400_000;
export const fullScreenFloor = 450;
const pct = (n, d) => d ? `${(100 * n / d).toFixed(1)}%` : "—";
const dateStamp = (d) => Date.parse(`${d}T00:00:00Z`);
const tickDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const series = [
  { key: "above50", title: "Above 50-day", color: "#4fd8ff", dash: "" },
  { key: "above200", title: "Above 200-day", color: "#f2c14e", dash: "6 3" },
  { key: "aboveBoth", title: "Above both", color: "#62f6a2", dash: "2 3" }
];

function validRow(row) {
  return typeof row.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(row.date) && Number.isFinite(dateStamp(row.date))
    && Number.isInteger(row.eligible) && row.eligible > 0 && Number.isInteger(row.screened) && row.screened >= row.eligible
    && series.every(({key}) => Number.isInteger(row[key]) && row[key] >= 0 && row[key] <= row.eligible);
}

export function visibleBreadth(sessions, range) {
  const points = sessions.filter(validRow).sort((a, b) => a.date.localeCompare(b.date));
  const end = dateStamp(points.at(-1)?.date);
  return Number.isFinite(range) ? points.filter((p) => (end - dateStamp(p.date)) / day < range) : points;
}

function adjacentWeekdays(a, b) {
  let next = dateStamp(a) + day;
  while ([0, 6].includes(new Date(next).getUTCDay())) next += day;
  return next === dateStamp(b);
}

export function breadthSegments(points) {
  const segments = [];
  let current = [];
  for (const p of points) {
    if (current.length && (p.eligible < fullScreenFloor || !adjacentWeekdays(current.at(-1).date, p.date))) {
      segments.push(current);
      current = [];
    }
    if (p.eligible >= fullScreenFloor) current.push(p);
  }
  if (current.length) segments.push(current);
  return segments;
}

export function breadthSvg(points, width) {
  const w = Math.max(270, Math.floor(width || 700)), h = w < 460 ? 220 : 270;
  const left = 45, right = w - 18, top = 14, bottom = h - 36;
  const start = dateStamp(points[0].date), end = dateStamp(points.at(-1).date);
  const x = (d) => end === start ? (left + right) / 2 : left + (dateStamp(d) - start) / (end - start) * (right - left);
  const y = (f) => bottom - f * (bottom - top);
  const f = (n) => n.toFixed(2);
  const shapePoints = breadthSegments(points);
  const yGrid = [0, .25, .5, .75, 1].map((t) =>
    `<line x1="${left}" x2="${right}" y1="${y(t)}" y2="${y(t)}" class="breadth-grid"/><text x="${left - 8}" y="${y(t) + 4}" text-anchor="end">${t * 100}%</text>`).join("");
  const nTicks = Math.min(points.length, w < 460 ? 3 : 6);
  const xTicks = Array.from({ length: nTicks }, (_, i) => {
    const px = end === start ? x(points[0].date) : left + i / (nTicks - 1) * (right - left);
    const label = tickDate.format(new Date(nTicks === 1 ? start : start + i / (nTicks - 1) * (end - start)));
    const anchor = nTicks === 1 ? "middle" : i === 0 ? "start" : i === nTicks - 1 ? "end" : "middle";
    return `<text x="${px}" y="${bottom + 20}" text-anchor="${anchor}">${label}</text>`;
  }).join("");
  const lines = series.map(({key,title,color,dash}) => {
    const paths = shapePoints.filter((s) => s.length > 1).map((s) => {
      const d = s.map((p, i) => `${i ? "L" : "M"}${f(x(p.date))},${f(y(p[key] / p.eligible))}`).join(" ");
      return `<path d="${d}" fill="none" stroke="${color}" stroke-width="1.8" stroke-dasharray="${dash}" />`;
    }).join("");
    const dots = points.map((p) => {
      const thin = p.eligible < fullScreenFloor;
      return `<circle cx="${f(x(p.date))}" cy="${f(y(p[key]/p.eligible))}" r="${thin ? 4 : 2.25}" fill="${thin ? "var(--panel-soft)" : color}" stroke="${color}" stroke-width="${thin ? 2 : 0}"><title>${p.date} · ${title}: ${pct(p[key],p.eligible)} (${p[key]}/${p.eligible} eligible; ${p.screened} screened)${thin ? " · small screen" : ""}</title></circle>`;
    }).join("");
    return paths + dots;
  }).join("");
  return `<svg class="breadth-svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="Daily share of screened stocks above each moving average. Use the data table below for exact values.">${yGrid}${xTicks}${lines}</svg>`;
}

export function renderMarketBreadth(panel, sessions, Observer = globalThis.ResizeObserver) {
  const range = panel.querySelector("[data-breadth-range]");
  const plot = panel.querySelector("[data-breadth-plot]");
  const legend = panel.querySelector("[data-breadth-legend]");
  const table = panel.querySelector("tbody");
  const note = panel.querySelector("[data-breadth-summary]");
  const draw = () => {
    const points = visibleBreadth(sessions, range.value === "all" ? Infinity : Number(range.value));
    const last = points.at(-1);
    if (!last) {
      note.textContent = "No verified daily observations are available.";
      return;
    }
    note.textContent = `Latest: ${last.date} • ${last.eligible} eligible of ${last.screened} screened stocks`;
    legend.innerHTML = series.map(({key,title,color,dash}) => `<div class="breadth-stat">
      <svg width="24" height="10" aria-hidden="true"><line x1="0" x2="24" y1="5" y2="5" stroke="${color}" stroke-dasharray="${dash}" stroke-width="2"/></svg>
      <span>${title}</span><strong>${pct(last[key],last.eligible)}</strong></div>`).join("");
    table.innerHTML = [...points].reverse().map((p) => `<tr><th scope="row">${p.date}${p.eligible < fullScreenFloor ? " (small screen)" : ""}</th>
      <td>${p.eligible} / ${p.screened}</td>${series.map(({key}) => `<td>${pct(p[key],p.eligible)} (${p[key]})</td>`).join("")}</tr>`).join("");
    plot.innerHTML = breadthSvg(points, plot.clientWidth);
  };
  range.addEventListener("change", draw);
  if (Observer) new Observer(() => {
    const points = visibleBreadth(sessions, range.value === "all" ? Infinity : Number(range.value));
    if (points.length && plot.clientWidth) plot.innerHTML = breadthSvg(points, plot.clientWidth);
  }).observe(plot);
  draw();
}
