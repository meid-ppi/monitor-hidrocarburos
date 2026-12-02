/* Monitor Producción Hidrocarburos Argentina - PPI
   Lógica de filtros duales (Globales / Independientes), gráficos Chart.js y exportación PNG/Excel/CSV */

const MONTHS_ES = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];
const MONTHS_FULL_ES = [
  "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
  "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"
];

const COLORS = {
  navy: "#0B1F3A",
  steel: "#4A749F",
  slate: "#94A8BE",
  accent: "#2294F2",
  navyAlpha: "rgba(11, 31, 58, 0.88)",
  steelAlpha: "rgba(74, 116, 159, 0.85)",
  slateAlpha: "rgba(148, 168, 190, 0.80)",
};

const state = {
  raw: null,
  independentMode: false,
  rangePreset: "3A",
  dateFrom: null, // "YYYY-MM"
  dateTo: null,   // "YYYY-MM"
  ytdMonth: 12,
  metrics: { c4: "total", c5: "total" },
  filters: {
    global:  { cuenca: new Set(), provincia: new Set(), empresa: new Set() },
    summary: { cuenca: new Set(), provincia: new Set(), empresa: new Set() },
    c1:      { cuenca: new Set(), provincia: new Set(), empresa: new Set() },
    c2:      { cuenca: new Set(), provincia: new Set(), empresa: new Set() },
    c3:      { cuenca: new Set(), provincia: new Set(), empresa: new Set() },
    c4:      { cuenca: new Set(), provincia: new Set(), empresa: new Set() },
    c5:      { cuenca: new Set(), provincia: new Set(), empresa: new Set() },
  },
  charts: {},
  lastSeriesGlobal: [],
  lastSummaryRows: [],
};

// Plugin para dibujar badges de variación interanual sobre las barras del Gráfico 5 (YTD)
const ytdBadgePlugin = {
  id: "ytdBadges",
  afterDatasetsDraw(chart) {
    const yoyList = chart.options.plugins?.ytdBadges?.yoyList;
    if (!yoyList || !yoyList.length) return;

    const { ctx } = chart;
    const metaTop = chart.getDatasetMeta(chart.data.datasets.length - 1);
    if (!metaTop || !metaTop.data) return;

    ctx.save();
    ctx.font = "600 10px Inter, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    metaTop.data.forEach((bar, i) => {
      const pct = yoyList[i];
      if (pct === null || pct === undefined || !isFinite(pct)) return;
      const text = (pct >= 0 ? "+" : "") + pct.toFixed(1).replace(".", ",") + "%";
      const padX = 6;
      const w = ctx.measureText(text).width + padX * 2;
      const h = 16;
      const x = bar.x;
      const y = Math.max(bar.y - 13, 12);

      ctx.fillStyle = pct >= 0 ? "#E6F4EA" : "#FCE8E6";
      ctx.beginPath();
      ctx.roundRect(x - w / 2, y - h / 2, w, h, 8);
      ctx.fill();

      ctx.fillStyle = pct >= 0 ? "#137333" : "#C5221F";
      ctx.fillText(text, x, y + 0.5);
    });
    ctx.restore();
  },
};

Chart.register(ytdBadgePlugin);

// ---------- Formateadores ----------
const fmtNum = (n, dec = 1) => {
  if (n === null || n === undefined || !isFinite(n)) return "-";
  return n.toLocaleString("es-AR", { minimumFractionDigits: dec, maximumFractionDigits: dec });
};

const fmtPct = (pct) => {
  if (pct === null || pct === undefined || !isFinite(pct)) return "s/d";
  const sign = pct > 0 ? "+" : "";
  return `${sign}${pct.toFixed(1).replace(".", ",")}%`;
};

const ymKey = (y, m) => `${y}-${String(m).padStart(2, "0")}`;
const ymLabel = (y, m) => `${MONTHS_ES[m - 1]}-${String(y).slice(-2)}`;

function calcPct(curr, prev) {
  if (!prev || Math.abs(prev) < 1e-6) return null;
  return ((curr - prev) / prev) * 100;
}

// ---------- Datos de respaldo (Demo si aún no corrió GitHub Actions) ----------
function buildDemoData() {
  const cuencas = ["Neuquina", "Golfo San Jorge", "Austral", "Cuyana", "Noroeste"];
  const provincias = ["Neuquén", "Chubut", "Santa Cruz", "Mendoza", "Río Negro", "Tierra del Fuego"];
  const empresas = ["YPF S.A.", "Pan American Energy", "Vista Energy", "Tecpetrol", "Pluspetrol", "Total Austral", "Pampa Energía"];
  const recursos = ["Convencional", "Shale", "Tight"];
  const rows = [];

  for (let y = 2017; y <= 2026; y++) {
    const maxM = y === 2026 ? 10 : 12;
    for (let m = 1; m <= maxM; m++) {
      const t = (y - 2017) * 12 + m;
      const seasonal = 1 + 0.08 * Math.sin((m - 4) * Math.PI / 6);
      // Neuquina Shale (crecimiento fuerte)
      rows.push([y, m, 0, 0, 0, 1, +(60 + t * 2.1).toFixed(2), +(12 + t * 0.32 * seasonal).toFixed(2), +((12 + t * 0.32 * seasonal) * 5.8858).toFixed(2)]);
      rows.push([y, m, 0, 0, 2, 1, +(15 + t * 0.95).toFixed(2), +(2 + t * 0.04).toFixed(2), +((2 + t * 0.04) * 5.8858).toFixed(2)]);
      rows.push([y, m, 0, 0, 3, 1, +(8 + t * 0.12).toFixed(2), +(10 + t * 0.14 * seasonal).toFixed(2), +((10 + t * 0.14 * seasonal) * 5.8858).toFixed(2)]);
      // Neuquina Tight
      rows.push([y, m, 0, 0, 6, 2, +(12 + Math.sin(t / 6) * 2).toFixed(2), +(16 + Math.sin(t / 5) * 2 * seasonal).toFixed(2), +((16 + Math.sin(t / 5) * 2 * seasonal) * 5.8858).toFixed(2)]);
      // Golfo San Jorge Convencional
      rows.push([y, m, 1, 1, 1, 0, +(Math.max(95, 165 - t * 0.42)).toFixed(2), +(11 * seasonal).toFixed(2), +((11 * seasonal) * 5.8858).toFixed(2)]);
      rows.push([y, m, 1, 2, 0, 0, +(Math.max(70, 130 - t * 0.35)).toFixed(2), +(8 * seasonal).toFixed(2), +((8 * seasonal) * 5.8858).toFixed(2)]);
      // Austral Convencional
      rows.push([y, m, 2, 5, 5, 0, +(22).toFixed(2), +(32 * seasonal).toFixed(2), +((32 * seasonal) * 5.8858).toFixed(2)]);
      // Cuyana / Noroeste
      rows.push([y, m, 3, 3, 0, 0, +(Math.max(45, 72 - t * 0.18)).toFixed(2), +(4).toFixed(2), +(4 * 5.8858).toFixed(2)]);
      rows.push([y, m, 4, 4, 4, 0, +(18).toFixed(2), +(7 * seasonal).toFixed(2), +((7 * seasonal) * 5.8858).toFixed(2)]);
    }
  }

  return {
    updated_at: "Vista Previa (Demo)",
    cuencas,
    provincias,
    empresas,
    recursos,
    rows,
    isDemo: true,
  };
}

// ---------- Carga de Datos ----------
async function loadData() {
  try {
    const res = await fetch("data/produccion.json", { cache: "no-store" });
    if (!res.ok) throw new Error("No existe data/produccion.json");
    const json = await res.json();
    if (!json.rows || !json.rows.length) throw new Error("JSON vacío");
    state.raw = json;
  } catch (err) {
    console.warn("Usando datos de vista previa:", err.message);
    state.raw = buildDemoData();
    document.getElementById("demoBanner").classList.remove("hidden");
  }
}

// ---------- Multi-Select Component ----------
function renderMultiSelect(container, scope, field, label, optionsList) {
  container.innerHTML = "";
  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.className = "ms-trigger";

  const panel = document.createElement("div");
  panel.className = "ms-panel hidden";

  const search = document.createElement("input");
  search.type = "text";
  search.className = "ms-search";
  search.placeholder = `Buscar ${label.toLowerCase()}...`;

  const actions = document.createElement("div");
  actions.className = "ms-actions";
  const btnAll = document.createElement("button");
  btnAll.type = "button";
  btnAll.textContent = "Todos";
  const btnNone = document.createElement("button");
  btnNone.type = "button";
  btnNone.textContent = "Limpiar";
  actions.append(btnAll, btnNone);

  const list = document.createElement("div");
  list.className = "ms-list";

  const selSet = state.filters[scope][field];

  function updateTriggerLabel() {
    if (selSet.size === 0) {
      trigger.innerHTML = `<span>${label}: Todos</span><span>▾</span>`;
      trigger.classList.remove("has-selection");
    } else if (selSet.size === 1) {
      const idx = Array.from(selSet)[0];
      trigger.innerHTML = `<span>${optionsList[idx]}</span><span>▾</span>`;
      trigger.classList.add("has-selection");
    } else {
      trigger.innerHTML = `<span>${label} (${selSet.size})</span><span>▾</span>`;
      trigger.classList.add("has-selection");
    }
  }

  function renderOptions(query = "") {
    list.innerHTML = "";
    const q = query.trim().toLowerCase();
    optionsList.forEach((opt, idx) => {
      if (q && !opt.toLowerCase().includes(q)) return;
      const row = document.createElement("label");
      row.className = "ms-option";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = selSet.has(idx);
      cb.addEventListener("change", () => {
        if (cb.checked) selSet.add(idx);
        else selSet.delete(idx);
        updateTriggerLabel();
        updateAll();
      });
      const span = document.createElement("span");
      span.textContent = opt;
      row.append(cb, span);
      list.appendChild(row);
    });
  }

  search.addEventListener("input", () => renderOptions(search.value));
  btnAll.addEventListener("click", () => {
    selSet.clear();
    updateTriggerLabel();
    renderOptions(search.value);
    updateAll();
  });
  btnNone.addEventListener("click", () => {
    selSet.clear();
    updateTriggerLabel();
    renderOptions(search.value);
    updateAll();
  });

  trigger.addEventListener("click", (e) => {
    e.stopPropagation();
    document.querySelectorAll(".ms-panel").forEach((p) => {
      if (p !== panel) p.classList.add("hidden");
    });
    panel.classList.toggle("hidden");
    if (!panel.classList.contains("hidden")) {
      search.focus();
    }
  });

  panel.addEventListener("click", (e) => e.stopPropagation());
  panel.append(search, actions, list);
  container.append(trigger, panel);

  updateTriggerLabel();
  renderOptions();
}

function initFiltersUI() {
  const { cuencas, provincias, empresas } = state.raw;
  const defs = [
    { field: "cuenca", label: "Cuenca", list: cuencas },
    { field: "provincia", label: "Provincia", list: provincias },
    { field: "empresa", label: "Productor", list: empresas },
  ];

  // Globales
  document.querySelectorAll('#globalFiltersContainer .ms-wrapper').forEach((el) => {
    const f = el.dataset.filter;
    const def = defs.find((d) => d.field === f);
    renderMultiSelect(el, "global", def.field, def.label, def.list);
  });

  // Locales en cada tarjeta
  document.querySelectorAll(".local-filter-bar").forEach((bar) => {
    const scope = bar.dataset.localScope;
    bar.innerHTML = "";
    defs.forEach((def) => {
      const wrap = document.createElement("div");
      wrap.className = "ms-wrapper";
      bar.appendChild(wrap);
      renderMultiSelect(wrap, scope, def.field, def.label, def.list);
    });
  });

  document.addEventListener("click", () => {
    document.querySelectorAll(".ms-panel").forEach((p) => p.classList.add("hidden"));
  });
}

// ---------- Agregación de Datos ----------
function getActiveFilter(scope) {
  return state.independentMode ? state.filters[scope] : state.filters.global;
}

function aggregateMonthly(scope) {
  const f = getActiveFilter(scope);
  const byYM = new Map();
  const rows = state.raw.rows;

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (f.cuenca.size && !f.cuenca.has(r[2])) continue;
    if (f.provincia.size && !f.provincia.has(r[3])) continue;
    if (f.empresa.size && !f.empresa.has(r[4])) continue;

    const key = ymKey(r[0], r[1]);
    let acc = byYM.get(key);
    if (!acc) {
      acc = {
        anio: r[0], mes: r[1], key,
        oilConv: 0, oilShale: 0, oilTight: 0,
        gasConv: 0, gasShale: 0, gasTight: 0,
        gasKboed: 0,
      };
      byYM.set(key, acc);
    }
    const rec = r[5]; // 0=Conv, 1=Shale, 2=Tight
    if (rec === 0) { acc.oilConv += r[6]; acc.gasConv += r[7]; }
    else if (rec === 1) { acc.oilShale += r[6]; acc.gasShale += r[7]; }
    else { acc.oilTight += r[6]; acc.gasTight += r[7]; }
    acc.gasKboed += r[8];
  }

  return Array.from(byYM.values())
    .sort((a, b) => (a.anio - b.anio) || (a.mes - b.mes))
    .map((d) => ({
      ...d,
      oilTotal: d.oilConv + d.oilShale + d.oilTight,
      gasTotal: d.gasConv + d.gasShale + d.gasTight,
      totalKboed: d.oilConv + d.oilShale + d.oilTight + d.gasKboed,
    }));
}

function sliceByDateRange(series) {
  if (!series.length) return [];
  return series.filter((d) => {
    if (state.dateFrom && d.key < state.dateFrom) return false;
    if (state.dateTo && d.key > state.dateTo) return false;
    return true;
  });
}

function getScopeDescription(scope) {
  const f = getActiveFilter(scope);
  const parts = [];
  if (f.cuenca.size) parts.push(f.cuenca.size === 1 ? state.raw.cuencas[[...f.cuenca][0]] : `${f.cuenca.size} cuencas`);
  if (f.provincia.size) parts.push(f.provincia.size === 1 ? state.raw.provincias[[...f.provincia][0]] : `${f.provincia.size} provincias`);
  if (f.empresa.size) parts.push(f.empresa.size === 1 ? state.raw.empresas[[...f.empresa][0]] : `${f.empresa.size} productores`);
  return parts.length ? parts.join(" · ") : "Total Nacional";
}

// ---------- Tabla Resumen ----------
function renderSummaryTable() {
  const series = aggregateMonthly("summary");
  const tbody = document.getElementById("summaryTbody");
  document.getElementById("summarySubtitle").textContent = getScopeDescription("summary");

  if (!series.length) {
    tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;padding:20px;color:#64748B;">Sin datos para los filtros seleccionados</td></tr>`;
    return;
  }

  const cur = series[series.length - 1];
  const prevMKey = cur.mes === 1 ? ymKey(cur.anio - 1, 12) : ymKey(cur.anio, cur.mes - 1);
  const prevYKey = ymKey(cur.anio - 1, cur.mes);

  const prevM = series.find((d) => d.key === prevMKey) || null;
  const prevY = series.find((d) => d.key === prevYKey) || null;

  document.getElementById("thCur").textContent = ymLabel(cur.anio, cur.mes);
  document.getElementById("thPrev").textContent = prevM ? ymLabel(prevM.anio, prevM.mes) : "Mes ant.";
  document.getElementById("thYoy").textContent = prevY ? ymLabel(prevY.anio, prevY.mes) : "Año ant.";

  const rowsDef = [
    { label: "Total (kboe/d)", key: "totalKboed", main: true },
    { label: "Oil (kboe/d)", key: "oilTotal", main: true },
    { label: "Convencional", key: "oilConv", main: false },
    { label: "Shale", key: "oilShale", main: false },
    { label: "Tight", key: "oilTight", main: false },
    { label: "Gas (MMm³/d)", key: "gasTotal", main: true },
    { label: "Convencional", key: "gasConv", main: false },
    { label: "Shale", key: "gasShale", main: false },
    { label: "Tight", key: "gasTight", main: false },
  ];

  const badgeHtml = (val) => {
    if (val === null || !isFinite(val)) return `<span class="badge-var badge-neu">s/d</span>`;
    const cls = val >= 0 ? "badge-pos" : "badge-neg";
    return `<span class="badge-var ${cls}">${fmtPct(val)}</span>`;
  };

  state.lastSummaryRows = [];
  tbody.innerHTML = rowsDef.map((row) => {
    const vCur = cur[row.key];
    const vPrev = prevM ? prevM[row.key] : null;
    const vYoy = prevY ? prevY[row.key] : null;
    const mom = calcPct(vCur, vPrev);
    const yoy = calcPct(vCur, vYoy);

    state.lastSummaryRows.push({
      Concepto: row.label,
      [ymLabel(cur.anio, cur.mes)]: Number(vCur.toFixed(2)),
      [prevM ? ymLabel(prevM.anio, prevM.mes) : "Mes ant."]: vPrev !== null ? Number(vPrev.toFixed(2)) : "",
      [prevY ? ymLabel(prevY.anio, prevY.mes) : "Año ant."]: vYoy !== null ? Number(vYoy.toFixed(2)) : "",
      "Var % m/m": mom !== null ? Number(mom.toFixed(2)) : "",
      "Var % i.a.": yoy !== null ? Number(yoy.toFixed(2)) : "",
    });

    return `
      <tr class="${row.main ? "row-main" : "row-sub"}">
        <td>${row.label}</td>
        <td>${fmtNum(vCur, 1)}</td>
        <td>${vPrev !== null ? fmtNum(vPrev, 1) : "-"}</td>
        <td>${vYoy !== null ? fmtNum(vYoy, 1) : "-"}</td>
        <td>${badgeHtml(mom)}</td>
        <td>${badgeHtml(yoy)}</td>
      </tr>
    `;
  }).join("");
}

// ---------- Helpers de Gráficos ----------
function destroyIfExists(id) {
  if (state.charts[id]) {
    state.charts[id].destroy();
    delete state.charts[id];
  }
}

const commonTooltip = {
  backgroundColor: "#0F172A",
  titleColor: "#FFFFFF",
  bodyColor: "#E2E8F0",
  padding: 10,
  cornerRadius: 7,
  titleFont: { family: "Inter", size: 12, weight: "600" },
  bodyFont: { family: "Inter", size: 11 },
};

// ---------- Gráfico 1: Barras Apiladas Total (kboe/d) ----------
function renderChartTotal() {
  const full = aggregateMonthly("c1");
  const data = sliceByDateRange(full);
  if (!state.independentMode) state.lastSeriesGlobal = data;

  destroyIfExists("chartTotal");
  const ctx = document.getElementById("chartTotal").getContext("2d");

  state.charts.chartTotal = new Chart(ctx, {
    type: "bar",
    data: {
      labels: data.map((d) => ymLabel(d.anio, d.mes)),
      datasets: [
        { label: "Oil (kboe/d)", data: data.map((d) => d.oilTotal), backgroundColor: COLORS.navy, borderRadius: 2 },
        { label: "Gas (kboe/d)", data: data.map((d) => d.gasKboed), backgroundColor: COLORS.steel, borderRadius: 2 },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { position: "top", labels: { boxWidth: 12, font: { family: "Inter", size: 11, weight: "600" } } },
        tooltip: {
          ...commonTooltip,
          callbacks: {
            label: (c) => ` ${c.dataset.label}: ${fmtNum(c.parsed.y, 1)}`,
            footer: (items) => {
              const tot = items.reduce((s, it) => s + (it.parsed.y || 0), 0);
              return `Total: ${fmtNum(tot, 1)} kboe/d`;
            },
          },
        },
      },
      scales: {
        x: { stacked: true, grid: { display: false }, ticks: { font: { family: "Inter", size: 10 }, maxRotation: 45 } },
        y: { stacked: true, beginAtZero: true, grid: { color: "#E2E8F0" }, ticks: { font: { family: "Inter", size: 10 } } },
      },
    },
  });
}

// ---------- KPI Helper para Gráficos 2 y 3 ----------
function updateKpiBox(prefix, fullSeries, field, unit) {
  const valEl = document.getElementById(`kpi${prefix}Val`);
  const momEl = document.getElementById(`kpi${prefix}Mom`);
  const yoyEl = document.getElementById(`kpi${prefix}Yoy`);

  if (!fullSeries.length) {
    valEl.textContent = `- ${unit}`;
    momEl.textContent = "- m/m";
    yoyEl.textContent = "- i.a.";
    return;
  }

  const cur = fullSeries[fullSeries.length - 1];
  const prevMKey = cur.mes === 1 ? ymKey(cur.anio - 1, 12) : ymKey(cur.anio, cur.mes - 1);
  const prevYKey = ymKey(cur.anio - 1, cur.mes);
  const prevM = fullSeries.find((d) => d.key === prevMKey);
  const prevY = fullSeries.find((d) => d.key === prevYKey);

  const mom = prevM ? calcPct(cur[field], prevM[field]) : null;
  const yoy = prevY ? calcPct(cur[field], prevY[field]) : null;

  valEl.textContent = `${fmtNum(cur[field], 1)} ${unit}`;

  const setPill = (el, pct, suffix) => {
    el.textContent = `${fmtPct(pct)} ${suffix}`;
    el.className = "kpi-pill " + (pct === null ? "badge-neu" : pct >= 0 ? "badge-pos" : "badge-neg");
  };
  setPill(momEl, mom, "m/m");
  setPill(yoyEl, yoy, "i.a.");
}

// ---------- Gráficos 2 y 3: Áreas Apiladas (Gas / Oil) ----------
function renderStackedArea(canvasId, scope, fields, unit, kpiPrefix, totalField) {
  const full = aggregateMonthly(scope);
  const data = sliceByDateRange(full);
  updateKpiBox(kpiPrefix, full, totalField, unit);

  destroyIfExists(canvasId);
  const ctx = document.getElementById(canvasId).getContext("2d");

  state.charts[canvasId] = new Chart(ctx, {
    type: "line",
    data: {
      labels: data.map((d) => ymLabel(d.anio, d.mes)),
      datasets: [
        {
          label: "Convencional",
          data: data.map((d) => d[fields.conv]),
          backgroundColor: COLORS.navyAlpha,
          borderColor: COLORS.navy,
          borderWidth: 1.5,
          fill: true,
          pointRadius: 0,
          pointHoverRadius: 4,
          tension: 0.25,
        },
        {
          label: "Shale",
          data: data.map((d) => d[fields.shale]),
          backgroundColor: COLORS.steelAlpha,
          borderColor: COLORS.steel,
          borderWidth: 1.5,
          fill: true,
          pointRadius: 0,
          pointHoverRadius: 4,
          tension: 0.25,
        },
        {
          label: "Tight",
          data: data.map((d) => d[fields.tight]),
          backgroundColor: COLORS.slateAlpha,
          borderColor: COLORS.slate,
          borderWidth: 1.5,
          fill: true,
          pointRadius: 0,
          pointHoverRadius: 4,
          tension: 0.25,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { position: "top", labels: { boxWidth: 12, font: { family: "Inter", size: 11, weight: "600" } } },
        tooltip: {
          ...commonTooltip,
          callbacks: {
            label: (c) => ` ${c.dataset.label}: ${fmtNum(c.parsed.y, 1)} ${unit}`,
            footer: (items) => {
              const tot = items.reduce((s, it) => s + (it.parsed.y || 0), 0);
              return `Total: ${fmtNum(tot, 1)} ${unit}`;
            },
          },
        },
      },
      scales: {
        x: { grid: { display: false }, ticks: { font: { family: "Inter", size: 10 }, maxRotation: 45 } },
        y: { stacked: true, beginAtZero: true, grid: { color: "#E2E8F0" }, ticks: { font: { family: "Inter", size: 10 } } },
      },
    },
  });
}

// ---------- Gráfico 4: Promedio Anual (Años completos) ----------
function renderChartAnnual() {
  const full = aggregateMonthly("c4");
  const metric = state.metrics.c4;

  const byYear = new Map();
  full.forEach((d) => {
    if (!byYear.has(d.anio)) byYear.set(d.anio, { oil: 0, gasK: 0, gasM: 0, count: 0 });
    const y = byYear.get(d.anio);
    y.oil += d.oilTotal;
    y.gasK += d.gasKboed;
    y.gasM += d.gasTotal;
    y.count += 1;
  });

  // Omitir año en curso incompleto (solo años con 12 meses, ya que YTD está en Gráfico 5)
  const years = Array.from(byYear.entries())
    .filter(([, v]) => v.count === 12)
    .sort((a, b) => a[0] - b[0]);

  const labels = years.map(([yr]) => String(yr));
  let datasets = [];
  let unit = "kboe/d";

  if (metric === "total") {
    datasets = [
      { label: "Oil (kboe/d)", data: years.map(([, v]) => v.oil / v.count), backgroundColor: COLORS.navy, borderRadius: 2 },
      { label: "Gas (kboe/d)", data: years.map(([, v]) => v.gasK / v.count), backgroundColor: COLORS.steel, borderRadius: 2 },
    ];
  } else if (metric === "oil") {
    datasets = [
      { label: "Oil (kboe/d)", data: years.map(([, v]) => v.oil / v.count), backgroundColor: COLORS.navy, borderRadius: 3 },
    ];
  } else {
    unit = "MMm³/d";
    datasets = [
      { label: "Gas (MMm³/d)", data: years.map(([, v]) => v.gasM / v.count), backgroundColor: COLORS.steel, borderRadius: 3 },
    ];
  }

  destroyIfExists("chartAnnual");
  const ctx = document.getElementById("chartAnnual").getContext("2d");

  state.charts.chartAnnual = new Chart(ctx, {
    type: "bar",
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { position: "top", labels: { boxWidth: 12, font: { family: "Inter", size: 11, weight: "600" } } },
        tooltip: {
          ...commonTooltip,
          callbacks: {
            title: (items) => `Promedio ${items[0].label}`,
            label: (c) => ` ${c.dataset.label}: ${fmtNum(c.parsed.y, 1)}`,
            footer: (items) => metric === "total"
              ? `Total: ${fmtNum(items.reduce((s, i) => s + i.parsed.y, 0), 1)} kboe/d`
              : "",
          },
        },
      },
      scales: {
        x: { stacked: true, grid: { display: false }, ticks: { font: { family: "Inter", size: 10 } } },
        y: { stacked: true, beginAtZero: true, grid: { color: "#E2E8F0" }, ticks: { font: { family: "Inter", size: 10 } } },
      },
    },
  });
}

// ---------- Gráfico 5: Promedio YTD por Año ----------
function renderChartYtd() {
  const full = aggregateMonthly("c5");
  const metric = state.metrics.c5;
  const maxMonth = state.ytdMonth;

  document.getElementById("ytdSubtitle").textContent =
    `Promedio Enero – ${MONTHS_FULL_ES[maxMonth - 1]} por año`;

  const byYear = new Map();
  full.forEach((d) => {
    if (d.mes > maxMonth) return;
    if (!byYear.has(d.anio)) byYear.set(d.anio, { oil: 0, gasK: 0, gasM: 0, count: 0 });
    const y = byYear.get(d.anio);
    y.oil += d.oilTotal;
    y.gasK += d.gasKboed;
    y.gasM += d.gasTotal;
    y.count += 1;
  });

  const years = Array.from(byYear.entries())
    .filter(([, v]) => v.count > 0)
    .sort((a, b) => a[0] - b[0]);

  const labels = years.map(([yr]) => String(yr));
  const totalsForYoy = years.map(([, v]) => {
    if (metric === "total") return (v.oil + v.gasK) / v.count;
    if (metric === "oil") return v.oil / v.count;
    return v.gasM / v.count;
  });

  const yoyList = totalsForYoy.map((val, i) => (i === 0 ? null : calcPct(val, totalsForYoy[i - 1])));
  const lastIdx = years.length - 1;

  let datasets = [];
  if (metric === "total") {
    datasets = [
      {
        label: "Oil (kboe/d)",
        data: years.map(([, v]) => v.oil / v.count),
        backgroundColor: years.map((_, i) => (i === lastIdx ? "#1D4E89" : COLORS.navy)),
        borderRadius: 2,
      },
      {
        label: "Gas (kboe/d)",
        data: years.map(([, v]) => v.gasK / v.count),
        backgroundColor: years.map((_, i) => (i === lastIdx ? COLORS.accent : COLORS.steel)),
        borderRadius: 2,
      },
    ];
  } else if (metric === "oil") {
    datasets = [
      {
        label: "Oil (kboe/d)",
        data: years.map(([, v]) => v.oil / v.count),
        backgroundColor: years.map((_, i) => (i === lastIdx ? COLORS.accent : COLORS.navy)),
        borderRadius: 3,
      },
    ];
  } else {
    datasets = [
      {
        label: "Gas (MMm³/d)",
        data: years.map(([, v]) => v.gasM / v.count),
        backgroundColor: years.map((_, i) => (i === lastIdx ? COLORS.accent : COLORS.steel)),
        borderRadius: 3,
      },
    ];
  }

  destroyIfExists("chartYtd");
  const ctx = document.getElementById("chartYtd").getContext("2d");

  state.charts.chartYtd = new Chart(ctx, {
    type: "bar",
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      layout: { padding: { top: 22 } },
      interaction: { mode: "index", intersect: false },
      plugins: {
        ytdBadges: { yoyList },
        legend: { position: "top", labels: { boxWidth: 12, font: { family: "Inter", size: 11, weight: "600" } } },
        tooltip: {
          ...commonTooltip,
          callbacks: {
            title: (items) => `${items[0].label} (Ene–${MONTHS_ES[maxMonth - 1]})`,
            label: (c) => ` ${c.dataset.label}: ${fmtNum(c.parsed.y, 1)}`,
            footer: (items) => {
              const idx = items[0].dataIndex;
              const tot = totalsForYoy[idx];
              const u = metric === "gas" ? "MMm³/d" : "kboe/d";
              const varTxt = yoyList[idx] !== null ? ` (${fmtPct(yoyList[idx])} i.a.)` : "";
              return `Promedio: ${fmtNum(tot, 1)} ${u}${varTxt}`;
            },
          },
        },
      },
      scales: {
        x: { stacked: true, grid: { display: false }, ticks: { font: { family: "Inter", size: 10 } } },
        y: { stacked: true, beginAtZero: true, grid: { color: "#E2E8F0" }, ticks: { font: { family: "Inter", size: 10 } } },
      },
    },
  });
}

// ---------- Rango de Fechas ----------
function applyRangePreset(preset) {
  state.rangePreset = preset;
  const all = aggregateMonthly("global");
  if (!all.length) return;

  const latest = all[all.length - 1];
  const first = all[0];
  let fromY = first.anio;
  let fromM = first.mes;

  if (preset === "YTD") {
    fromY = latest.anio;
    fromM = 1;
  } else if (preset === "1A") {
    fromY = latest.anio - 1;
    fromM = latest.mes;
  } else if (preset === "3A") {
    fromY = latest.anio - 3;
    fromM = latest.mes;
  } else if (preset === "5A") {
    fromY = latest.anio - 5;
    fromM = latest.mes;
  }

  const candidate = ymKey(fromY, fromM);
  state.dateFrom = candidate < first.key ? first.key : candidate;
  state.dateTo = latest.key;

  document.getElementById("dateFrom").value = state.dateFrom;
  document.getElementById("dateTo").value = state.dateTo;
  document.querySelectorAll("#rangePills button").forEach((b) => {
    b.classList.toggle("active", b.dataset.range === preset);
  });
}

// ---------- Exportación PNG / Excel / CSV ----------
function exportChartPng(chartId, filename) {
  const chart = state.charts[chartId];
  if (!chart) return;
  const srcCanvas = chart.canvas;
  const out = document.createElement("canvas");
  out.width = srcCanvas.width;
  out.height = srcCanvas.height;
  const ctx = out.getContext("2d");
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(srcCanvas, 0, 0);

  const link = document.createElement("a");
  link.download = `${filename}.png`;
  link.href = out.toDataURL("image/png", 1.0);
  link.click();
}

function buildExportSeries() {
  const series = sliceByDateRange(aggregateMonthly("global"));
  return series.map((d) => ({
    Anio: d.anio,
    Mes: d.mes,
    Periodo: d.key,
    "Oil_Convencional_kboed": Number(d.oilConv.toFixed(2)),
    "Oil_Shale_kboed": Number(d.oilShale.toFixed(2)),
    "Oil_Tight_kboed": Number(d.oilTight.toFixed(2)),
    "Oil_Total_kboed": Number(d.oilTotal.toFixed(2)),
    "Gas_Convencional_MMm3d": Number(d.gasConv.toFixed(2)),
    "Gas_Shale_MMm3d": Number(d.gasShale.toFixed(2)),
    "Gas_Tight_MMm3d": Number(d.gasTight.toFixed(2)),
    "Gas_Total_MMm3d": Number(d.gasTotal.toFixed(2)),
    "Gas_Equivalente_kboed": Number(d.gasKboed.toFixed(2)),
    "Total_Hidrocarburos_kboed": Number(d.totalKboed.toFixed(2)),
  }));
}

function exportExcel() {
  const wb = XLSX.utils.book_new();
  const wsSummary = XLSX.utils.json_to_sheet(state.lastSummaryRows);
  const wsSeries = XLSX.utils.json_to_sheet(buildExportSeries());
  XLSX.utils.book_append_sheet(wb, wsSummary, "Resumen Ultimo Mes");
  XLSX.utils.book_append_sheet(wb, wsSeries, "Serie Mensual");
  XLSX.writeFile(wb, "Monitor_Hidrocarburos_Argentina_PPI.xlsx");
}

function exportCsv() {
  const rows = buildExportSeries();
  if (!rows.length) return;
  const headers = Object.keys(rows[0]);
  const csv = [
    headers.join(","),
    ...rows.map((r) => headers.map((h) => r[h]).join(",")),
  ].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = "Monitor_Hidrocarburos_Argentina_PPI.csv";
  link.click();
}

// ---------- Render General ----------
function updateAll() {
  renderSummaryTable();
  renderChartTotal();
  renderStackedArea(
    "chartGas", "c2",
    { conv: "gasConv", shale: "gasShale", tight: "gasTight" },
    "MMm³/d", "Gas", "gasTotal"
  );
  renderStackedArea(
    "chartOil", "c3",
    { conv: "oilConv", shale: "oilShale", tight: "oilTight" },
    "kboe/d", "Oil", "oilTotal"
  );
  renderChartAnnual();
  renderChartYtd();
}

// ---------- Inicialización ----------
async function init() {
  await loadData();
  document.getElementById("updatedBadge").textContent = `Actualizado: ${state.raw.updated_at}`;

  // Inicializar selector de mes YTD al último mes disponible
  const all = aggregateMonthly("global");
  const latestMonth = all.length ? all[all.length - 1].mes : 12;
  state.ytdMonth = latestMonth;

  const ytdSelect = document.getElementById("ytdMonthSelect");
  MONTHS_FULL_ES.forEach((mName, idx) => {
    const opt = document.createElement("option");
    opt.value = idx + 1;
    opt.textContent = `Hasta mes: ${mName}`;
    if (idx + 1 === latestMonth) opt.selected = true;
    ytdSelect.appendChild(opt);
  });

  ytdSelect.addEventListener("change", (e) => {
    state.ytdMonth = Number(e.target.value);
    renderChartYtd();
  });

  initFiltersUI();
  applyRangePreset("3A");

  // Eventos de rango de fechas
  document.querySelectorAll("#rangePills button").forEach((btn) => {
    btn.addEventListener("click", () => {
      applyRangePreset(btn.dataset.range);
      updateAll();
    });
  });

  ["dateFrom", "dateTo"].forEach((id) => {
    document.getElementById(id).addEventListener("change", (e) => {
      state[id] = e.target.value || null;
      document.querySelectorAll("#rangePills button").forEach((b) => b.classList.remove("active"));
      updateAll();
    });
  });

  // Toggle Filtros Globales / Independientes
  document.getElementById("toggleIndependent").addEventListener("change", (e) => {
    state.independentMode = e.target.checked;
    document.getElementById("filterModeLabel").textContent =
      state.independentMode ? "Filtros: Independientes" : "Filtros: Globales";
    document.getElementById("globalFiltersContainer").style.opacity = state.independentMode ? "0.45" : "1";
    document.querySelectorAll(".local-filter-bar").forEach((bar) => {
      bar.classList.toggle("hidden", !state.independentMode);
    });
    updateAll();
  });

  // Limpiar filtros globales
  document.getElementById("btnClearGlobal").addEventListener("click", () => {
    state.filters.global.cuenca.clear();
    state.filters.global.provincia.clear();
    state.filters.global.empresa.clear();
    initFiltersUI();
    updateAll();
  });

  // Segmented toggles Gráficos 4 y 5
  document.querySelectorAll(".segmented-bar").forEach((bar) => {
    const group = bar.dataset.metricGroup;
    bar.querySelectorAll("button").forEach((btn) => {
      btn.addEventListener("click", () => {
        bar.querySelectorAll("button").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.metrics[group] = btn.dataset.metric;
        if (group === "c4") renderChartAnnual();
        else renderChartYtd();
      });
    });
  });

  // Export PNG buttons
  document.querySelectorAll(".btn-png").forEach((btn) => {
    btn.addEventListener("click", () => {
      exportChartPng(btn.dataset.exportChart, btn.dataset.title);
    });
  });

  // Export Excel / CSV dropdown
  const btnExport = document.getElementById("btnExportData");
  const exportMenu = document.getElementById("exportMenu");
  btnExport.addEventListener("click", (e) => {
    e.stopPropagation();
    exportMenu.classList.toggle("hidden");
  });
  document.addEventListener("click", () => exportMenu.classList.add("hidden"));
  document.getElementById("exportXlsx").addEventListener("click", exportExcel);
  document.getElementById("exportCsv").addEventListener("click", exportCsv);

  updateAll();
}

init();
