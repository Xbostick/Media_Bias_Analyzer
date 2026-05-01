const el = {
  datasetSelect: document.getElementById("datasetSelect"),
  refreshDatasetsBtn: document.getElementById("refreshDatasetsBtn"),
  selectDatasetBtn: document.getElementById("selectDatasetBtn"),
  uploadFile: document.getElementById("uploadFile"),
  uploadDatasetBtn: document.getElementById("uploadDatasetBtn"),
  extractFromUrls: document.getElementById("extractFromUrls"),
  analyzeBtn: document.getElementById("analyzeBtn"),
  startDate: document.getElementById("startDate"),
  endDate: document.getElementById("endDate"),
  applyFiltersBtn: document.getElementById("applyFiltersBtn"),
  summaryCards: document.getElementById("summaryCards"),
  toast: document.getElementById("toast"),
  progressContainer: document.getElementById("progressContainer"),
  progressText: document.getElementById("progressText"),
  progressMeta: document.getElementById("progressMeta"),
  progressBar: document.getElementById("progressBar"),
  mediaControls: document.getElementById("mediaControls"),
  mediaControlsList: document.getElementById("mediaControlsList"),
  panel: document.querySelector(".panel"),
  drawer: document.getElementById("drawer"),
  drawerTitle: document.getElementById("drawerTitle"),
  drawerSubtitle: document.getElementById("drawerSubtitle"),
  drawerCloseBtn: document.getElementById("drawerCloseBtn"),
  drawerSearch: document.getElementById("drawerSearch"),
  drawerMeta: document.getElementById("drawerMeta"),
  drawerList: document.getElementById("drawerList"),
  drawerText: document.getElementById("drawerText"),
  drawerTextToggleBtn: document.getElementById("drawerTextToggleBtn"),
  drawerCopyBtn: document.getElementById("drawerCopyBtn"),
};

const palette = { primary: "#20b2aa", secondary: "#70d6cf", tertiary: "#0e7490" };

const chartTheme = {
  grid: "rgba(230, 255, 251, 0.18)",
  ticks: "rgba(230, 255, 251, 0.75)",
  title: "rgba(230, 255, 251, 0.9)",
};

// Global Chart.js theme for dark UI.
if (window.Chart) {
  Chart.defaults.color = chartTheme.ticks;
  Chart.defaults.borderColor = chartTheme.grid;
  Chart.defaults.scale.grid.color = chartTheme.grid;
  Chart.defaults.scale.ticks.color = chartTheme.ticks;
  Chart.defaults.plugins.legend.labels.color = chartTheme.ticks;
}

const state = {
  charts: { histogram: null, media: null, timeline: null },
  progressTimer: null,
  etaTimer: null,
  extractionStartMs: null,
  lastProgress: null, // {current,total,etaSec}
  mediaSeriesOptions: {},
  lastResponse: null,
  activeSource: "none", // 'none' | 'bundled' | 'upload'
  drawer: {
    open: false,
    bin: null, // {index,low,high}
    mediaLabel: null,
    items: [],
    filteredItems: [],
    selectedRowId: null,
  },
};

async function fetchJson(url, options = {}) {
  const response = await fetch(url, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = data.detail || "Unexpected API error";
    throw new Error(detail);
  }
  return data;
}

function showToast(message, isError = false) {
  el.toast.textContent = message;
  el.toast.className = `toast show${isError ? " error" : ""}`;
  window.setTimeout(() => {
    el.toast.className = "toast";
  }, 2800);
}

function setActiveSource(source) {
  state.activeSource = source;
  el.selectDatasetBtn.classList.remove("source-selected-bundled", "source-selected-upload");
  el.uploadDatasetBtn.classList.remove("source-selected-bundled", "source-selected-upload");
  if (source === "bundled") {
    el.selectDatasetBtn.classList.add("source-selected-bundled");
  }
  if (source === "upload") {
    el.uploadDatasetBtn.classList.add("source-selected-upload");
  }
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function setDrawerOpen(open) {
  state.drawer.open = Boolean(open);
  if (state.drawer.open) {
    if (el.panel) {
      el.panel.classList.add("panel-hidden");
    }
    el.drawer.classList.remove("hidden");
    el.drawer.classList.add("open");
    el.drawer.setAttribute("aria-hidden", "false");
    window.setTimeout(() => {
      el.drawerSearch?.focus?.();
    }, 0);
    return;
  }
  if (el.panel) {
    el.panel.classList.remove("panel-hidden");
  }
  el.drawer.classList.remove("open");
  el.drawer.setAttribute("aria-hidden", "true");
}

function formatBinLabel(bin) {
  if (!bin) return "";
  const low = Number(bin.low);
  const high = Number(bin.high);
  if (Number.isFinite(low) && Number.isFinite(high)) {
    return `[${low.toFixed(0)}, ${high.toFixed(0)})`;
  }
  return "";
}

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function rgbToHex(r, g, b) {
  const toHex = (n) => Math.round(n).toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

// Color scale: -10 (blue) -> 0 (green) -> 10 (red)
function scoreToColor(score) {
  if (typeof score !== "number" || !Number.isFinite(score)) {
    return "var(--text)";
  }
  const s = Math.max(-10, Math.min(10, score));
  const blue = { r: 59, g: 130, b: 246 }; // #3b82f6
  const green = { r: 34, g: 197, b: 94 }; // #22c55e
  const red = { r: 239, g: 68, b: 68 }; // #ef4444

  if (s <= 0) {
    const t = clamp01((s + 10) / 10); // -10..0 => 0..1
    return rgbToHex(lerp(blue.r, green.r, t), lerp(blue.g, green.g, t), lerp(blue.b, green.b, t));
  }
  const t = clamp01(s / 10); // 0..10 => 0..1
  return rgbToHex(lerp(green.r, red.r, t), lerp(green.g, red.g, t), lerp(green.b, red.b, t));
}

function smoothMovingAverage(values, windowSize = 5) {
  const w = Math.max(1, Math.floor(windowSize));
  if (w <= 1) {
    return values.slice();
  }
  const half = Math.floor(w / 2);
  return values.map((_, idx) => {
    let sum = 0;
    let count = 0;
    for (let j = idx - half; j <= idx + half; j += 1) {
      const v = values[j];
      if (typeof v === "number" && Number.isFinite(v)) {
        sum += v;
        count += 1;
      }
    }
    if (!count) return null;
    return Number((sum / count).toFixed(3));
  });
}

function solveLinearSystem(A, b) {
  // Gaussian elimination with partial pivoting.
  const n = A.length;
  const M = A.map((row, i) => row.slice().concat([b[i]]));
  for (let col = 0; col < n; col += 1) {
    let pivotRow = col;
    let pivotAbs = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r += 1) {
      const v = Math.abs(M[r][col]);
      if (v > pivotAbs) {
        pivotAbs = v;
        pivotRow = r;
      }
    }
    if (!pivotAbs || !Number.isFinite(pivotAbs)) {
      return null;
    }
    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }
    const pivot = M[col][col];
    for (let c = col; c <= n; c += 1) {
      M[col][c] /= pivot;
    }
    for (let r = 0; r < n; r += 1) {
      if (r === col) continue;
      const factor = M[r][col];
      if (!factor) continue;
      for (let c = col; c <= n; c += 1) {
        M[r][c] -= factor * M[col][c];
      }
    }
  }
  return M.map((row) => row[n]);
}

function polynomialTrend(values, degree = 3) {
  const n = values.length;
  const points = [];
  for (let i = 0; i < n; i += 1) {
    const y = values[i];
    if (typeof y === "number" && Number.isFinite(y)) {
      // Scale x to [-1, 1] to keep the fit numerically stable.
      const x = n <= 1 ? 0 : (2 * i) / (n - 1) - 1;
      points.push({ x, y });
    }
  }
  const d = Math.max(1, Math.floor(degree));
  const k = d + 1;
  if (points.length < k) {
    return values.slice();
  }

  // Normal equations: (X^T X) a = X^T y
  const XtX = Array.from({ length: k }, () => Array.from({ length: k }, () => 0));
  const Xty = Array.from({ length: k }, () => 0);

  for (const p of points) {
    const xpows = [1];
    for (let j = 1; j < k; j += 1) {
      xpows[j] = xpows[j - 1] * p.x;
    }
    for (let r = 0; r < k; r += 1) {
      Xty[r] += xpows[r] * p.y;
      for (let c = 0; c < k; c += 1) {
        XtX[r][c] += xpows[r] * xpows[c];
      }
    }
  }

  const a = solveLinearSystem(XtX, Xty);
  if (!a) {
    return values.slice();
  }

  const out = new Array(n);
  for (let i = 0; i < n; i += 1) {
    const x = n <= 1 ? 0 : (2 * i) / (n - 1) - 1;
    let yhat = 0;
    let xpow = 1;
    for (let j = 0; j < k; j += 1) {
      yhat += a[j] * xpow;
      xpow *= x;
    }
    out[i] = Number.isFinite(yhat) ? Number(yhat.toFixed(3)) : null;
  }
  return out;
}

function renderDrawerList(items) {
  const safeItems = Array.isArray(items) ? items : [];
  el.drawerMeta.textContent = `${safeItems.length} shown`;
  el.drawerList.innerHTML = safeItems
    .map((item) => {
      const title = item.title || "(untitled)";
      const url = item.url || "";
      const media = item.media_name || "";
      const date = item.indexed_date || "";
      const score = typeof item.bias_score === "number" ? item.bias_score.toFixed(3) : "n/a";
      const titleColor = scoreToColor(item.bias_score);
      const rowId = item.row_id;
      const canView = Number.isInteger(rowId);
      const safeTitle = escapeHtml(title);
      const safeMedia = escapeHtml(media);
      const safeDate = escapeHtml(date);
      const safeUrl = escapeHtml(url);
      return `
        <div class="article-item">
          <div class="article-title">
            ${
              url
                ? `<a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="color:${escapeHtml(titleColor)}">${safeTitle}</a>`
                : `<span style="color:${escapeHtml(titleColor)}">${safeTitle}</span>`
            }
          </div>
          <div class="article-meta">
            <div><strong>score</strong> ${escapeHtml(score)}</div>
            ${media ? `<div><strong>media</strong> ${safeMedia}</div>` : ""}
            ${date ? `<div><strong>date</strong> ${safeDate}</div>` : ""}
          </div>
          <div class="article-actions">
            <button class="drawer-action" type="button" data-action="view-text" data-row-id="${canView ? String(rowId) : ""}" ${canView ? "" : "disabled"}>
              View text
            </button>
          </div>
        </div>
      `;
    })
    .join("");
}

function applyDrawerSearch() {
  const query = (el.drawerSearch.value || "").trim().toLowerCase();
  if (!query) {
    state.drawer.filteredItems = state.drawer.items.slice();
    renderDrawerList(state.drawer.filteredItems);
    return;
  }
  state.drawer.filteredItems = state.drawer.items.filter((it) => {
    const hay = `${it.title || ""} ${it.media_name || ""} ${it.url || ""}`.toLowerCase();
    return hay.includes(query);
  });
  renderDrawerList(state.drawer.filteredItems);
}

async function openHistogramBinDrawer({ binIndex, mediaLabel }) {
  const payload = {
    bin_index: binIndex,
    media_label: mediaLabel || null,
    media_names: visibleMediaNames(),
    start_date: el.startDate.value || null,
    end_date: el.endDate.value || null,
  };
  const data = await fetchJson("/api/articles/bin", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  state.drawer.bin = data.bin;
  state.drawer.mediaLabel = mediaLabel || null;
  state.drawer.items = data.items || [];
  state.drawer.filteredItems = state.drawer.items.slice();
  state.drawer.selectedRowId = null;

  el.drawerTitle.textContent = `Histogram bin ${formatBinLabel(data.bin)} · ${mediaLabel || "All"}`;
  el.drawerSubtitle.textContent = `Click “View text” to load the original text for a row_id.`;
  el.drawerSearch.value = "";
  el.drawerText.textContent = "";

  renderDrawerList(state.drawer.filteredItems);
  setDrawerOpen(true);
}

async function openMediaDrawer(mediaName) {
  const payload = {
    media_name: mediaName,
    media_names: visibleMediaNames(),
    start_date: el.startDate.value || null,
    end_date: el.endDate.value || null,
  };
  const data = await fetchJson("/api/articles/media", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  state.drawer.bin = null;
  state.drawer.mediaLabel = mediaName;
  state.drawer.items = data.items || [];
  state.drawer.filteredItems = state.drawer.items.slice();
  state.drawer.selectedRowId = null;

  el.drawerTitle.textContent = `Media boxplot · ${mediaName}`;
  el.drawerSubtitle.textContent = "Articles sorted by bias_score (high → low).";
  el.drawerSearch.value = "";
  el.drawerText.textContent = "";

  renderDrawerList(state.drawer.filteredItems);
  setDrawerOpen(true);
}

async function openTimelinePointDrawer({ date, mediaName }) {
  const payload = {
    date,
    media_name: mediaName && mediaName !== "Overall" ? mediaName : null,
    media_names: visibleMediaNames(),
    start_date: el.startDate.value || null,
    end_date: el.endDate.value || null,
  };
  const data = await fetchJson("/api/articles/timeline_point", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  state.drawer.bin = null;
  state.drawer.mediaLabel = mediaName || "Overall";
  state.drawer.items = data.items || [];
  state.drawer.filteredItems = state.drawer.items.slice();
  state.drawer.selectedRowId = null;

  el.drawerTitle.textContent = `Timeline · ${data.date} · ${data.media_name || "Overall"}`;
  el.drawerSubtitle.textContent = "Articles for this day sorted by bias_score (high → low).";
  el.drawerSearch.value = "";
  el.drawerText.textContent = "";

  renderDrawerList(state.drawer.filteredItems);
  setDrawerOpen(true);

  const first = state.drawer.items?.[0];
  if (first && Number.isInteger(first.row_id)) {
    loadArticleText(first.row_id).catch(() => undefined);
  }
}

async function loadArticleText(rowId) {
  const data = await fetchJson("/api/articles/text", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ row_id: rowId }),
  });
  const subtitle = el.drawerSubtitle;
  const title = data.title || "(untitled)";
  subtitle.textContent = "";
  subtitle.append(document.createTextNode(title));
  if (data.media_name) {
    subtitle.append(document.createTextNode(` · ${data.media_name}`));
  }
  if (data.bias_score != null) {
    subtitle.append(document.createTextNode(` · score ${Number(data.bias_score).toFixed(3)}`));
  }
  if (data.url) {
    subtitle.append(document.createTextNode(" · "));
    const sourceLink = document.createElement("a");
    sourceLink.href = data.url;
    sourceLink.textContent = "Source";
    sourceLink.target = "_blank";
    sourceLink.rel = "noopener noreferrer";
    subtitle.append(sourceLink);
  }
  el.drawerText.textContent = data.text || "";
  const box = el.drawer.querySelector(".drawer-text");
  if (box) {
    box.classList.remove("collapsed");
  }
  if (el.drawerTextToggleBtn) {
    el.drawerTextToggleBtn.textContent = "Collapse";
  }
}

function visibleMediaNames() {
  const labels = Object.keys(state.mediaSeriesOptions);
  const visible = labels.filter((label) => state.mediaSeriesOptions[label]?.visible !== false);
  return visible;
}

function readPalette() {
  return palette;
}

function showProgress(text) {
  el.progressContainer.classList.remove("hidden");
  el.progressText.textContent = text;
}

function setProgress(percent) {
  el.progressBar.style.width = `${Math.max(0, Math.min(percent, 100))}%`;
}

function hideProgress() {
  el.progressContainer.classList.add("hidden");
  if (state.progressTimer) {
    window.clearInterval(state.progressTimer);
    state.progressTimer = null;
  }
  if (state.etaTimer) {
    window.clearInterval(state.etaTimer);
    state.etaTimer = null;
  }
  state.extractionStartMs = null;
}

function formatHms(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hh = String(Math.floor(s / 3600)).padStart(2, "0");
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

function startExtractionProgress() {
  hideProgress();
  showProgress("Extracting article text from URLs...");
  setProgress(0);
  state.extractionStartMs = Date.now();
  el.progressMeta.textContent = "Elapsed: 00:00:00 · ETA: estimating...";
  state.lastProgress = null;

  // Keep elapsed ticking even before first progress event arrives.
  if (state.etaTimer) {
    window.clearInterval(state.etaTimer);
  }
  state.etaTimer = window.setInterval(() => {
    const elapsedSec = state.extractionStartMs ? (Date.now() - state.extractionStartMs) / 1000 : 0;
    if (!state.lastProgress) {
      el.progressMeta.textContent = `Elapsed: ${formatHms(elapsedSec)} · ETA: estimating...`;
      return;
    }
    const { current, total, etaSec } = state.lastProgress;
    if (etaSec == null || !Number.isFinite(etaSec)) {
      el.progressMeta.textContent = `Progress: ${current}/${total} · Elapsed: ${formatHms(elapsedSec)} · ETA: estimating...`;
      return;
    }
    const finishAt = new Date(Date.now() + etaSec * 1000);
    const finishStr = finishAt.toLocaleTimeString();
    el.progressMeta.textContent = `Progress: ${current}/${total} · Elapsed: ${formatHms(elapsedSec)} · Remaining: ${formatHms(etaSec)} · Finish ~ ${finishStr}`;
  }, 500);
}

function completeProgress(doneText) {
  if (state.progressTimer) {
    window.clearInterval(state.progressTimer);
    state.progressTimer = null;
  }
  if (state.etaTimer) {
    window.clearInterval(state.etaTimer);
    state.etaTimer = null;
  }
  if (state.extractionStartMs) {
    const elapsedSeconds = (Date.now() - state.extractionStartMs) / 1000;
    localStorage.setItem("last_url_extract_seconds", String(Math.round(elapsedSeconds)));
  }
  setProgress(100);
  el.progressText.textContent = doneText;
  el.progressMeta.textContent = "Done.";
  window.setTimeout(() => {
    hideProgress();
    setProgress(0);
  }, 800);
}

function updateProgressFromIterations(current, total, serverElapsedSec = null, serverEtaSec = null) {
  // When the backend provides elapsed/eta, prefer them. With parallel downloads, client-side
  // timing can drift due to buffering and out-of-order completions.
  if (serverElapsedSec != null && Number.isFinite(serverElapsedSec)) {
    // Back-calculate a stable "start" timestamp so the rest of the UI can keep ticking.
    state.extractionStartMs = Date.now() - serverElapsedSec * 1000;
  }

  const elapsedSec = state.extractionStartMs ? (Date.now() - state.extractionStartMs) / 1000 : 0;
  const percent = total > 0 ? (current / total) * 100 : 0;
  setProgress(percent);

  let etaSec = null;
  if (serverEtaSec != null && Number.isFinite(serverEtaSec)) {
    etaSec = serverEtaSec;
  } else if (current > 0 && elapsedSec > 0 && total > 0) {
    const rate = current / elapsedSec;
    etaSec = (total - current) / rate;
  }
  state.lastProgress = { current, total, etaSec };

  if (etaSec === null || !Number.isFinite(etaSec)) {
    el.progressMeta.textContent = `Elapsed: ${formatHms(elapsedSec)} · ETA: estimating...`;
    return;
  }

  const finishAt = new Date(Date.now() + etaSec * 1000);
  const finishStr = finishAt.toLocaleTimeString();
  el.progressMeta.textContent = `Progress: ${current}/${total} · Elapsed: ${formatHms(elapsedSec)} · Remaining: ${formatHms(etaSec)} · Finish ~ ${finishStr}`;
}

function renderSummary(summary, filters) {
  const dateRange = filters?.indexed_date || {};
  const periodValue =
    dateRange.min && dateRange.max ? `${dateRange.min} .. ${dateRange.max}` : "n/a";
  const entries = [
    ["Rows", summary.rows ?? 0],
    ["Mean", summary.mean ?? 0],
    ["Median", summary.median ?? 0],
    ["Std", summary.std ?? 0],
    ["Min", summary.min ?? 0],
    ["Max", summary.max ?? 0],
    ["Data period", periodValue],
  ];
  el.summaryCards.innerHTML = entries
    .map(
      ([label, value]) =>
        `<div class="card"><div class="label">${label}</div><div class="value">${typeof value === "number" ? Number(value).toFixed(3) : escapeHtml(value)}</div></div>`,
    )
    .join("");
}

function hashToColor(seedText, fallback = "#20b2aa") {
  if (!seedText) {
    return fallback;
  }
  let hash = 0;
  for (let i = 0; i < seedText.length; i += 1) {
    hash = seedText.charCodeAt(i) + ((hash << 5) - hash);
  }
  const color = (hash & 0x00ffffff).toString(16).toUpperCase();
  return `#${"00000".substring(0, 6 - color.length)}${color}`;
}

function renderMediaControls(labels, defaultColor) {
  if (!labels.length) {
    el.mediaControls.classList.add("hidden");
    el.mediaControlsList.innerHTML = "";
    return;
  }

  labels.forEach((label) => {
    if (!state.mediaSeriesOptions[label]) {
      state.mediaSeriesOptions[label] = {
        visible: true,
        color: hashToColor(label, defaultColor),
      };
    }
  });

  const labelsSet = new Set(labels);
  Object.keys(state.mediaSeriesOptions).forEach((label) => {
    if (!labelsSet.has(label)) {
      delete state.mediaSeriesOptions[label];
    }
  });

  el.mediaControlsList.innerHTML = labels
    .map((label) => {
      const item = state.mediaSeriesOptions[label];
      const encodedLabel = encodeURIComponent(label);
      const safeLabel = escapeHtml(label);
      return `
        <div class="media-item">
          <label class="media-label">
            <input type="checkbox" data-media-label="${encodedLabel}" ${item.visible ? "checked" : ""} />
            <span title="${safeLabel}">${safeLabel}</span>
          </label>
          <input type="color" data-media-color="${encodedLabel}" value="${item.color}" />
        </div>
      `;
    })
    .join("");

  el.mediaControls.classList.remove("hidden");
}

function mediaSeriesForChart(chartsData, fallbackColor) {
  const labels = chartsData.media_boxplots?.labels || [];
  const values = chartsData.media_boxplots?.values || [];
  const filteredLabels = [];
  const filteredValues = [];
  const filteredColors = [];

  labels.forEach((label, index) => {
    const options = state.mediaSeriesOptions[label] || { visible: true, color: hashToColor(label, fallbackColor) };
    if (options.visible) {
      filteredLabels.push(label);
      filteredValues.push(values[index]);
      filteredColors.push(options.color);
    }
  });

  return { labels: filteredLabels, values: filteredValues, colors: filteredColors };
}

function ensureChart(chartRef, canvasId, type, labels, values, color, extraDataset = {}) {
  if (chartRef) {
    chartRef.destroy();
  }
  if (!window.Chart) {
    showToast("Chart.js is not loaded. Check your network / CDN access and reload.", true);
    return null;
  }
  const ctx = document.getElementById(canvasId);
  return new window.Chart(ctx, {
    type,
    data: {
      labels,
      datasets: [
        {
          label: canvasId,
          data: values,
          backgroundColor: color,
          borderColor: color,
          borderWidth: 2,
          fill: type === "line",
          tension: 0.25,
          ...extraDataset,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        y: { beginAtZero: type !== "line" },
      },
    },
  });
}

function ensureChartMulti(chartRef, canvasId, type, labels, datasets, options = {}) {
  if (chartRef) {
    chartRef.destroy();
  }
  if (!window.Chart) {
    showToast("Chart.js is not loaded. Check your network / CDN access and reload.", true);
    return null;
  }
  const ctx = document.getElementById(canvasId);
  const { plugins: userPlugins, ...restOptions } = options || {};
  const mergedPlugins = { legend: { display: true }, ...(userPlugins || {}) };
  return new window.Chart(ctx, {
    type,
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: mergedPlugins,
      ...restOptions,
    },
  });
}

function histogramBinIndexFromColumnHit(evt, chart) {
  if (!chart) return null;
  const xScale = chart.scales?.x;
  if (!xScale || typeof xScale.getValueForPixel !== "function") return null;
  const rel =
    typeof window.Chart?.helpers?.getRelativePosition === "function"
      ? window.Chart.helpers.getRelativePosition(evt, chart)
      : null;
  const x =
    typeof rel?.x === "number"
      ? rel.x
      : typeof evt?.x === "number"
        ? evt.x
        : evt?.native?.offsetX;
  const y =
    typeof rel?.y === "number"
      ? rel.y
      : typeof evt?.y === "number"
        ? evt.y
        : evt?.native?.offsetY;
  if (typeof x !== "number" || typeof y !== "number") return null;
  const area = chart.chartArea;
  if (!area) return null;

  const scaleTop = typeof xScale.top === "number" ? xScale.top : area.bottom;
  const scaleBottom = typeof xScale.bottom === "number" ? xScale.bottom : chart.height;
  const pad = 16;

  // Treat the whole column (plot area + x-axis label region) as a click/hover target.
  if (y < area.top - pad || y > scaleBottom + pad) return null;
  if (x < area.left - pad || x > area.right + pad) return null;

  const labelsLen = chart?.data?.labels?.length || 0;
  if (!labelsLen) return null;

  // Stable mapping: pick nearest bin by comparing pixel centers.
  // This avoids rounding artifacts that can cause every other bin to flicker.
  const getPix =
    typeof xScale.getPixelForValue === "function"
      ? (i) => xScale.getPixelForValue(i)
      : typeof xScale.getPixelForTick === "function"
        ? (i) => xScale.getPixelForTick(i)
        : null;

  if (getPix) {
    let bestIdx = null;
    let bestDist = Infinity;
    for (let i = 0; i < labelsLen; i += 1) {
      const px = getPix(i);
      if (typeof px !== "number" || !Number.isFinite(px)) continue;
      const d = Math.abs(px - x);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    return Number.isInteger(bestIdx) ? bestIdx : null;
  }

  // Fallback: whatever the scale returns (index or label).
  const raw = xScale.getValueForPixel(x);
  if (Number.isInteger(raw)) {
    return raw >= 0 && raw < labelsLen ? raw : null;
  }
  const idx = chart?.data?.labels?.indexOf(raw);
  return Number.isInteger(idx) && idx >= 0 ? idx : null;
}

function histogramActiveElementsForIndex(chart, binIndex, { skipZeros = false } = {}) {
  if (!chart || !Number.isInteger(binIndex) || binIndex < 0) return [];
  const out = [];
  const datasetsCount = chart?.data?.datasets?.length || 0;
  for (let datasetIndex = 0; datasetIndex < datasetsCount; datasetIndex += 1) {
    if (skipZeros) {
      const raw = chart?.data?.datasets?.[datasetIndex]?.data?.[binIndex];
      const v = typeof raw === "number" ? raw : Number(raw);
      if (!Number.isFinite(v) || v === 0) continue;
    }
    const meta = typeof chart.getDatasetMeta === "function" ? chart.getDatasetMeta(datasetIndex) : null;
    const elAtIndex = meta?.data?.[binIndex];
    if (elAtIndex) {
      out.push({ datasetIndex, index: binIndex });
    }
  }
  return out;
}

function renderCharts(chartsData, filters) {
  const palette = readPalette();
  renderMediaControls((filters?.media_names || []), palette.primary);
  const mediaSeries = mediaSeriesForChart(chartsData, palette.primary);

  const histogramLabels = chartsData.histogram.labels || [];
  const histogramSeries = chartsData.histogram.series || [];
  const histogramDatasets = histogramSeries
    .filter((s) => state.mediaSeriesOptions[s.label]?.visible !== false)
    .map((s) => {
      const color = state.mediaSeriesOptions[s.label]?.color || hashToColor(s.label, palette.secondary);
      return {
        label: s.label,
        data: s.values,
        backgroundColor: color + "66",
        borderColor: color,
        borderWidth: 1,
      };
    });
  state.charts.histogram = ensureChartMulti(
    state.charts.histogram,
    "histogramChart",
    "bar",
    histogramLabels,
    histogramDatasets,
    {
      plugins: {
        tooltip: {
          filter: (ctx) => {
            const v = typeof ctx?.parsed?.y === "number" ? ctx.parsed.y : Number(ctx?.raw);
            return Number.isFinite(v) && v !== 0;
          },
        },
      },
      interaction: { mode: "index", intersect: false },
      hover: { mode: "index", intersect: false },
      scales: { x: { stacked: true }, y: { stacked: true, beginAtZero: true } },
      onClick: (evt, activeEls, chart) => {
        const hit =
          chart && typeof chart.getElementsAtEventForMode === "function"
            ? chart.getElementsAtEventForMode(evt, "nearest", { intersect: true }, true)
            : [];
        if (hit && hit.length) {
          const first = hit[0];
          const binIndex = first.index;
          const datasetIndex = first.datasetIndex;
          const mediaLabel = chart?.data?.datasets?.[datasetIndex]?.label || "All";
          openHistogramBinDrawer({ binIndex, mediaLabel }).catch((e) => {
            showToast(e.message || "Failed to load bin articles", true);
          });
          return;
        }

        const binIndex = histogramBinIndexFromColumnHit(evt, chart);
        if (!Number.isInteger(binIndex)) return;
        const mediaLabel = "All";
        openHistogramBinDrawer({ binIndex, mediaLabel }).catch((e) => {
          showToast(e.message || "Failed to load bin articles", true);
        });
      },
      onHover: (evt, activeEls, chart) => {
        const hit =
          chart && typeof chart.getElementsAtEventForMode === "function"
            ? chart.getElementsAtEventForMode(evt, "nearest", { intersect: true }, true)
            : [];
        const seg = hit && hit.length ? hit[0] : null;

        const binIndex = histogramBinIndexFromColumnHit(evt, chart);
        const overColumn = Number.isInteger(binIndex);
        const cursor = seg || overColumn ? "pointer" : "default";
        if (chart?.canvas && chart.canvas.style.cursor !== cursor) {
          chart.canvas.style.cursor = cursor;
        }

        const rel =
          typeof window.Chart?.helpers?.getRelativePosition === "function"
            ? window.Chart.helpers.getRelativePosition(evt, chart)
            : null;
        const pos = { x: rel?.x ?? evt?.x ?? evt?.native?.offsetX, y: rel?.y ?? evt?.y ?? evt?.native?.offsetY };

        chart.$stickyTickHover = chart?.$stickyTickHover || { clearTimer: null, lastKey: null };
        if (chart.$stickyTickHover.clearTimer) {
          window.clearTimeout(chart.$stickyTickHover.clearTimer);
          chart.$stickyTickHover.clearTimer = null;
        }

        // Prefer segment-level hover when the cursor is actually over a stacked segment.
        if (seg && chart) {
          if (!chart.$origTooltipMode) {
            chart.$origTooltipMode = chart?.options?.plugins?.tooltip?.mode || "index";
          }
          if (chart?.options?.plugins?.tooltip) {
            chart.options.plugins.tooltip.mode = "nearest";
            chart.options.plugins.tooltip.intersect = true;
          }
          const active = [{ datasetIndex: seg.datasetIndex, index: seg.index }];
          const nextKey = `seg:${seg.datasetIndex}:${seg.index}`;
          if (chart.$stickyTickHover.lastKey !== nextKey) {
            chart.$stickyTickHover.lastKey = nextKey;
            chart.setActiveElements(active);
            chart.tooltip?.setActiveElements?.(active, pos);
            chart.update("none");
          }
          return;
        }

        // Otherwise, when hovering the column hit area (including x-axis labels), show the whole-column tooltip.
        if (overColumn && chart) {
          if (!chart.$origTooltipMode) {
            chart.$origTooltipMode = chart?.options?.plugins?.tooltip?.mode || "index";
          }
          if (chart?.options?.plugins?.tooltip) {
            chart.options.plugins.tooltip.mode = "index";
            chart.options.plugins.tooltip.intersect = false;
          }
          const active = histogramActiveElementsForIndex(chart, binIndex, { skipZeros: true });
          const nextKey = `col:${binIndex}`;
          if (active.length && chart.$stickyTickHover.lastKey !== nextKey) {
            chart.$stickyTickHover.lastKey = nextKey;
            chart.setActiveElements(active);
            chart.tooltip?.setActiveElements?.(active, pos);
            chart.update("none");
          }
          return;
        }

        // Clear forced tooltip with a small delay to avoid flicker on tiny cursor moves.
        if (!overColumn && chart) {
          if (!chart.$stickyTickHover.clearTimer) {
            chart.$stickyTickHover.clearTimer = window.setTimeout(() => {
              chart.$stickyTickHover.lastKey = null;
              chart.setActiveElements([]);
              chart.tooltip?.setActiveElements?.([], { x: 0, y: 0 });
              chart.update("none");
              chart.$stickyTickHover.clearTimer = null;
            }, 120);
          }
        }
      },
    },
  );

  // Boxplots per media_name
  // Dataset values format is {min,q1,median,q3,max} per label (Chart.js boxplot plugin).
  state.charts.media = ensureChartMulti(
    state.charts.media,
    "mediaChart",
    "boxplot",
    mediaSeries.labels,
    [
      {
        label: "Bias score",
        data: mediaSeries.values,
        backgroundColor: mediaSeries.colors.map((c) => c + "55"),
        borderColor: mediaSeries.colors,
        borderWidth: 1,
        outlierColor: mediaSeries.colors,
        itemRadius: 0,
      },
    ],
    {
      plugins: { legend: { display: false } },
      scales: { y: { beginAtZero: false } },
      onClick: (evt, activeEls, chart) => {
        if (!activeEls || !activeEls.length) return;
        const first = activeEls[0];
        const idx = first.index;
        const mediaName = chart?.data?.labels?.[idx];
        if (!mediaName) return;
        openMediaDrawer(String(mediaName)).catch((e) => {
          showToast(e.message || "Failed to load media articles", true);
        });
      },
    },
  );

  const timelineLabels = chartsData.timeline.labels || [];
  const timelineSeries = chartsData.timeline.series || [];
  const visibleTimelineSeries = timelineSeries.filter((s) => state.mediaSeriesOptions[s.label]?.visible !== false);

  // Build one overall line (mean across visible series), then render media-specific points (no lines).
  const overallValues = timelineLabels.map((_, idx) => {
    const vals = visibleTimelineSeries
      .map((s) => s.values?.[idx])
      .filter((v) => typeof v === "number" && Number.isFinite(v));
    if (!vals.length) {
      return null;
    }
    const sum = vals.reduce((a, b) => a + b, 0);
    return Number((sum / vals.length).toFixed(3));
  });

  const timelineDatasets = [
    {
      label: "Overall",
      data: overallValues,
      borderColor: palette.tertiary,
      backgroundColor: palette.tertiary + "22",
      borderWidth: 2,
      pointRadius: 3,
      pointHoverRadius: 5,
      tension: 0.25,
      fill: false,
      spanGaps: true,
    },
    ...visibleTimelineSeries.map((s) => {
      const color = state.mediaSeriesOptions[s.label]?.color || hashToColor(s.label, palette.primary);
      const trend = polynomialTrend(s.values || [], 3);
      return {
        label: `${s.label} trend`,
        data: trend,
        showLine: true,
        borderColor: color,
        backgroundColor: color + "15",
        pointRadius: 0,
        borderWidth: 2,
        tension: 0.25,
        fill: false,
        spanGaps: true,
        hidden: true,
      };
    }),
    // Raw points (no connecting line) on top of trends.
    ...visibleTimelineSeries.map((s) => {
      const color = state.mediaSeriesOptions[s.label]?.color || hashToColor(s.label, palette.primary);
      return {
        label: s.label,
        data: s.values,
        showLine: false,
        borderColor: color,
        backgroundColor: color,
        pointBackgroundColor: color,
        pointBorderColor: color,
        pointRadius: 3,
        pointHoverRadius: 5,
        borderWidth: 0,
        spanGaps: true,
      };
    }),
  ];
  state.charts.timeline = ensureChartMulti(
    state.charts.timeline,
    "timelineChart",
    "line",
    timelineLabels,
    timelineDatasets,
    {
      scales: {
        y: { beginAtZero: false },
        x: {
          ticks: {
            autoSkip: true,
            maxRotation: 45,
            minRotation: 45,
            padding: 6,
          },
        },
      },
      onClick: (evt, activeEls, chart) => {
        if (!activeEls || !activeEls.length) return;
        const first = activeEls[0];
        const idx = first.index;
        const datasetIndex = first.datasetIndex;
        const date = chart?.data?.labels?.[idx];
        const label = chart?.data?.datasets?.[datasetIndex]?.label || "Overall";
        const mediaName = String(label).replace(/\s+trend$/i, "").replace(/\s+points$/i, "");
        if (!date) return;
        openTimelinePointDrawer({ date: String(date), mediaName: String(mediaName) }).catch((e) => {
          showToast(e.message || "Failed to load timeline articles", true);
        });
      },
    },
  );
}

function fillFilters(filters) {
  const dateRange = filters.indexed_date || {};
  el.startDate.value = dateRange.min || "";
  el.endDate.value = dateRange.max || "";
}

async function loadDatasets() {
  const data = await fetchJson("/api/datasets");
  el.datasetSelect.innerHTML = data.datasets
    .map((dataset) => {
      const display = dataset.replace(/\.parquet$/i, "");
      return `<option value="${dataset}">${escapeHtml(display)}</option>`;
    })
    .join("");
}

async function useSelectedDataset() {
  const name = el.datasetSelect.value;
  if (!name) {
    showToast("Select a bundled dataset first.", true);
    return;
  }
  await fetchJson("/api/datasets/select", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  setActiveSource("bundled");
  showToast(`Dataset '${name.replace(/\\.parquet$/i, "")}' loaded.`);
}

async function uploadDataset() {
  if (!el.uploadFile.files.length) {
    showToast("Choose a file to upload.", true);
    return;
  }
  const formData = new FormData();
  formData.append("file", el.uploadFile.files[0]);
  const data = await fetchJson("/api/datasets/upload", {
    method: "POST",
    body: formData,
  });
  setActiveSource("upload");
  showToast(`Uploaded and saved as '${data.source.replace(/\\.parquet$/i, "")}'.`);
  await loadDatasets();
}

async function runAnalysis() {
  const payload = {
    extract_from_urls: Boolean(el.extractFromUrls.checked),
  };
  const needsExtractionProgress = payload.extract_from_urls;
  try {
    let data;
    if (needsExtractionProgress) {
      startExtractionProgress();
      const response = await fetch("/api/analyze_stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok || !response.body) {
        const err = await response.text();
        throw new Error(err || "Failed to start streaming analysis.");
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let buffer = "";
      let finished = false;

      const tryParseSseEvent = (part) => {
        const dataLines = part
          .split("\n")
          .filter((l) => l.startsWith("data:"))
          .map((l) => l.replace(/^data:\s?/, ""));
        if (!dataLines.length) return null;
        const payloadText = dataLines.join("\n").trim();
        if (!payloadText.startsWith("{") && !payloadText.startsWith("[")) {
          return null;
        }
        try {
          return JSON.parse(payloadText);
        } catch (e) {
          console.error("[analyze_stream] Stream parse error", {
            error: String(e),
            data_preview: payloadText.slice(0, 2000),
            data_preview_len: payloadText.slice(0, 2000).length,
          });
          throw new Error(`Stream parse error: ${String(e)} · data: ${payloadText.slice(0, 120)}`);
        }
      };

      while (true) {
        const { value, done } = await reader.read();
        if (done) {
          break;
        }
        buffer += decoder.decode(value, { stream: true }).replaceAll("\r\n", "\n");
        const parts = buffer.split("\n\n");
        buffer = parts.pop() || "";
        for (const part of parts) {
          const evt = tryParseSseEvent(part);
          if (!evt) continue;
          if (evt.type === "progress") {
            updateProgressFromIterations(evt.current, evt.total, evt.elapsed_s, evt.eta_s);
          }
          if (evt.type === "done") {
            data = evt.data;
            finished = true;
            try {
              await reader.cancel();
            } catch {
              // ignore
            }
            break;
          }
        }
        if (finished) {
          break;
        }
      }

      // Process any remaining buffered event (some servers may close without trailing blank line).
      if (!finished && buffer.trim()) {
        try {
          const evt = tryParseSseEvent(buffer);
          if (evt?.type === "done") {
            data = evt.data;
            finished = true;
          }
        } catch (e) {
          console.error("[analyze_stream] Buffer parse error at end", {
            error: String(e),
            buffer_preview: buffer.slice(0, 2000),
            buffer_preview_len: buffer.slice(0, 2000).length,
          });
          throw e;
        }
      }
      if (!data) {
        throw new Error("Streaming analysis finished without result.");
      }
    } else {
      data = await fetchJson("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    }
    state.lastResponse = data;
    renderSummary(data.summary, data.filters);
    renderCharts(data.charts, data.filters);
    fillFilters(data.filters);
    showToast(`Analysis complete: ${data.rows} rows.`);
    if (needsExtractionProgress) {
      completeProgress("Text extraction and analysis complete.");
    }
  } catch (error) {
    if (needsExtractionProgress) {
      hideProgress();
      setProgress(0);
    }
    throw error;
  }
}

async function applyFilters() {
  const payload = {
    media_names: visibleMediaNames(),
    start_date: el.startDate.value || null,
    end_date: el.endDate.value || null,
  };
  const data = await fetchJson("/api/visualize", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  state.lastResponse = { ...(state.lastResponse || {}), ...data };
  renderSummary(data.summary, data.filters);
  renderCharts(data.charts, data.filters);
  showToast(`Filters applied: ${data.rows} rows.`);
}

function withErrorBoundary(handler) {
  return async () => {
    try {
      await handler();
    } catch (error) {
      showToast(error.message || "Unexpected failure", true);
    }
  };
}

el.refreshDatasetsBtn.addEventListener("click", withErrorBoundary(loadDatasets));
el.selectDatasetBtn.addEventListener("click", withErrorBoundary(useSelectedDataset));
el.uploadDatasetBtn.addEventListener("click", withErrorBoundary(uploadDataset));
el.analyzeBtn.addEventListener("click", withErrorBoundary(runAnalysis));
el.applyFiltersBtn.addEventListener("click", withErrorBoundary(applyFilters));
el.mediaControlsList.addEventListener("change", (event) => {
  const target = event.target;
  if (!(target instanceof HTMLInputElement)) {
    return;
  }

  if (target.dataset.mediaLabel) {
    const label = decodeURIComponent(target.dataset.mediaLabel);
    state.mediaSeriesOptions[label] = {
      ...(state.mediaSeriesOptions[label] || {}),
      visible: target.checked,
    };
  }

  if (target.dataset.mediaColor) {
    const label = decodeURIComponent(target.dataset.mediaColor);
    state.mediaSeriesOptions[label] = {
      ...(state.mediaSeriesOptions[label] || {}),
      color: target.value,
    };
  }

  if (state.lastResponse) {
    renderSummary(state.lastResponse.summary, state.lastResponse.filters);
    renderCharts(state.lastResponse.charts, state.lastResponse.filters);
  } else if (state.charts.histogram) {
    applyFilters().catch(() => undefined);
  }
});

if (el.drawerCloseBtn) {
  el.drawerCloseBtn.addEventListener("click", () => setDrawerOpen(false));
}
window.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && state.drawer.open) {
    setDrawerOpen(false);
  }
});
el.drawerSearch?.addEventListener("input", () => applyDrawerSearch());
el.drawerList?.addEventListener("click", (event) => {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;
  const btn = target.closest?.("[data-action]");
  if (!btn) return;
  const action = btn.getAttribute("data-action");
  if (action === "view-text") {
    const raw = btn.getAttribute("data-row-id");
    const rowId = raw != null && raw !== "" ? Number(raw) : NaN;
    if (!Number.isInteger(rowId)) {
      showToast("This row has no row_id; re-run analysis.", true);
      return;
    }
    loadArticleText(rowId).catch((e) => showToast(e.message || "Failed to load article text", true));
  }
});
el.drawerCopyBtn?.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(el.drawerText.textContent || "");
    showToast("Copied text to clipboard.");
  } catch {
    showToast("Could not copy text.", true);
  }
});

if (el.drawerTextToggleBtn) {
  el.drawerTextToggleBtn.addEventListener("click", () => {
    const box = el.drawer.querySelector(".drawer-text");
    if (!box) return;
    const collapsed = box.classList.toggle("collapsed");
    el.drawerTextToggleBtn.textContent = collapsed ? "Expand" : "Collapse";
  });
}

loadDatasets().catch(() => {
  showToast("Could not load bundled datasets.", true);
});
