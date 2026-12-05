// Google Search Console ダッシュボード UI制御（GSC API直接連携版）
const STORAGE_KEY = "growdash_gsc_state_v1";

const METRICS = [
  {
    key: "clicks",
    label: "合計クリック数",
    shortLabel: "クリック数",
    theme: "blue",
    color: "#60A5FA",
    stroke: "#93C5FD",
    invertY: false,
    format: (v) => Math.round(v).toLocaleString("ja-JP"),
    axisFormat: (v) => (v >= 1000 ? `${(v / 1000).toFixed(1)}K` : `${Math.round(v)}`),
    icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" width="20" height="20"><path d="M4 4l7 16 2.5-6.5L20 11 4 4z"/></svg>`,
  },
  {
    key: "impressions",
    label: "合計表示回数",
    shortLabel: "表示回数",
    theme: "purple",
    color: "#C084FC",
    stroke: "#D8B4FE",
    invertY: false,
    format: (v) => Math.round(v).toLocaleString("ja-JP"),
    axisFormat: (v) => (v >= 1000 ? `${(v / 1000).toFixed(1)}K` : `${Math.round(v)}`),
    icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" width="20" height="20"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>`,
  },
  {
    key: "ctr",
    label: "平均CTR",
    shortLabel: "平均CTR",
    theme: "emerald",
    color: "#34D399",
    stroke: "#6EE7B7",
    invertY: false,
    format: (v) => `${v.toFixed(2)}%`,
    axisFormat: (v) => `${v.toFixed(1)}%`,
    icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" width="20" height="20"><path d="M19 5L5 19"/><circle cx="6.5" cy="6.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/></svg>`,
  },
  {
    key: "position",
    label: "平均掲載順位",
    shortLabel: "掲載順位",
    theme: "amber",
    color: "#FBBF24",
    stroke: "#FDE68A",
    invertY: true,
    format: (v) => `${v.toFixed(1)}位`,
    axisFormat: (v) => `${v.toFixed(0)}位`,
    icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" width="20" height="20"><path d="M12 19V5M5 12l7-7 7 7"/></svg>`,
  },
];

function createSampleData() {
  const daily = [];
  const start = new Date("2026-03-01");
  for (let i = 0; i < 28; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    const date = d.toISOString().slice(0, 10);
    const wave = Math.sin(i * 0.65) * 45 + (d.getDay() === 2 || d.getDay() === 3 ? 65 : 0);
    const clicks = Math.round(310 + i * 9.5 + wave);
    const impressions = Math.round(8200 + i * 210 + wave * 18);
    const ctr = (clicks / impressions) * 100;
    const position = Math.max(4.2, 13.8 - i * 0.14 - Math.sin(i * 0.5) * 0.6);
    daily.push({ date, clicks, impressions, ctr, position });
  }
  return {
    isLive: false,
    siteUrl: "",
    daily,
    devices: [
      { label: "モバイル", clicks: 7820, color: "#8B5CF6" },
      { label: "PC", clicks: 4120, color: "#FB7185" },
      { label: "タブレット", clicks: 540, color: "#2DD4BF" },
    ],
    queries: [
      { query: "ダッシュボード デザイン 例", clicks: 1420, impressions: 24800, ctr: 5.73, position: 3.4 },
      { query: "google search console 分析", clicks: 980, impressions: 19400, ctr: 5.05, position: 5.1 },
      { query: "seo クリック率 改善", clicks: 760, impressions: 18200, ctr: 4.18, position: 6.8 },
      { query: "検索パフォーマンス api 連携", clicks: 540, impressions: 9600, ctr: 5.63, position: 4.2 },
      { query: "個人ダッシュボード 作り方", clicks: 410, impressions: 11200, ctr: 3.66, position: 8.5 },
    ],
  };
}

let state = loadState();
let availableSites = [];
let activeMetrics = ["clicks", "impressions"];
let currentPeriod = "28";
let showAllQueries = false;
let toastTimer = null;

function loadState() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (parsed?.daily?.length) return parsed;
    }
  } catch {
    // フォールバック
  }
  return createSampleData();
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // 無視
  }
}

function showToast(message) {
  const toast = document.getElementById("toast");
  toast.textContent = message;
  toast.classList.add("is-visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("is-visible"), 3200);
}

// --- GAS 連携フロー ---
function openApiModal() {
  const cfg = GscApi.loadConfig();
  document.getElementById("gasUrlInput").value = cfg.gasUrl || "";
  document.getElementById("gasTokenInput").value = cfg.apiToken || "";
  const ga4Input = document.getElementById("ga4PropertyIdInput");
  if (ga4Input && typeof Ga4RealtimeWidget !== "undefined") {
    ga4Input.value = Ga4RealtimeWidget.loadConfig().propertyId || "";
  }
  document.getElementById("apiModal").hidden = false;
}
window.openApiModal = openApiModal;

function closeApiModal() {
  document.getElementById("apiModal").hidden = true;
}

async function syncSiteData(siteUrl = "", silent = false) {
  if (!silent) showToast(siteUrl ? `データ取得中: ${siteUrl}` : "GASから最新データを取得中...");
  const data = await GscApi.fetchDashboardData(siteUrl, 90);
  if (data.sites?.length) {
    availableSites = data.sites;
  }
  if (!data.daily.length) {
    renderSiteSelector();
    if (!silent) showToast("指定サイトに直近90日間の検索データがありませんでした");
    return;
  }
  state = {
    isLive: true,
    siteUrl: data.siteUrl,
    daily: data.daily,
    devices: data.devices,
    queries: data.queries,
  };
  GscApi.saveConfig({ siteUrl: data.siteUrl });
  saveState();
  renderSiteSelector();
  renderAll();
  if (!silent) showToast(`GSC実データを更新しました（${data.daily.length}日分）`);
}

function renderSiteSelector() {
  const wrap = document.getElementById("siteSelectWrap");
  const select = document.getElementById("siteSelect");
  if (!availableSites.length) {
    wrap.hidden = true;
    return;
  }
  wrap.hidden = false;
  select.innerHTML = availableSites
    .map((url) => `<option value="${url}" ${url === state.siteUrl ? "selected" : ""}>${url}</option>`)
    .join("");
}

async function connectGoogle() {
  const cfg = GscApi.loadConfig();
  if (!cfg.gasUrl.trim()) {
    openApiModal();
    return;
  }
  try {
    await syncSiteData(cfg.siteUrl || state.siteUrl || "");
  } catch (err) {
    showToast(err.message || "GASからのデータ取得に失敗しました");
  }
}

// --- 集計・描画 ---
function getFilteredRange() {
  const all = state.daily;
  if (currentPeriod === "all") return { current: all, prev: [] };
  const days = Number(currentPeriod);
  const current = all.slice(-days);
  const prev = all.slice(Math.max(0, all.length - days * 2), Math.max(0, all.length - days));
  return { current, prev };
}

function summarize(rows) {
  if (!rows.length) return { clicks: 0, impressions: 0, ctr: 0, position: 0 };
  const clicks = rows.reduce((s, r) => s + r.clicks, 0);
  const impressions = rows.reduce((s, r) => s + r.impressions, 0);
  const ctr = impressions > 0 ? (clicks / impressions) * 100 : 0;
  const position = rows.reduce((s, r) => s + r.position, 0) / rows.length;
  return { clicks, impressions, ctr, position };
}

function calcDelta(curr, prev, invertBetter = false) {
  if (!prev || prev === 0) return { text: "—", isGood: true };
  if (invertBetter) {
    const diff = prev - curr;
    return { text: `${diff >= 0 ? "↑" : "↓"} ${Math.abs(diff).toFixed(1)}`, isGood: diff >= 0 };
  }
  const pct = ((curr - prev) / prev) * 100;
  return { text: `${pct >= 0 ? "↑" : "↓"} ${Math.abs(pct).toFixed(1)}%`, isGood: pct >= 0 };
}

function formatShortDate(dateStr) {
  const m = dateStr.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  return m ? `${Number(m[2])}/${Number(m[3])}` : dateStr;
}

function buildSmoothPath(points) {
  if (points.length < 2) return "";
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const cx = (p0.x + p1.x) / 2;
    d += ` C ${cx} ${p0.y}, ${cx} ${p1.y}, ${p1.x} ${p1.y}`;
  }
  return d;
}

function renderSparkline(values, stroke, id, invertY = false) {
  const w = 220;
  const h = 38;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => {
    const norm = (v - min) / span;
    const ratio = invertY ? 1 - norm : norm;
    return {
      x: 6 + (i * (w - 12)) / Math.max(values.length - 1, 1),
      y: h - 6 - ratio * (h - 14),
    };
  });
  const line = buildSmoothPath(pts);
  const area = `${line} L ${pts[pts.length - 1].x} ${h} L ${pts[0].x} ${h} Z`;
  return `
    <svg class="sparkline" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="sp-${id}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${stroke}" stop-opacity="0.35"/>
          <stop offset="100%" stop-color="${stroke}" stop-opacity="0"/>
        </linearGradient>
      </defs>
      <path d="${area}" fill="url(#sp-${id})"/>
      <path d="${line}" fill="none" stroke="${stroke}" stroke-width="2.2" stroke-linecap="round"/>
    </svg>`;
}

function toggleMetric(key) {
  if (activeMetrics.includes(key)) {
    if (activeMetrics.length === 1) {
      showToast("最低1つの指標を表示する必要があります");
      return;
    }
    activeMetrics = activeMetrics.filter((k) => k !== key);
  } else {
    activeMetrics = [...activeMetrics, key];
  }
  renderAll();
}

function renderKpis(current, prev) {
  const currSum = summarize(current);
  const prevSum = summarize(prev);
  const grid = document.getElementById("kpiGrid");

  grid.innerHTML = METRICS.map((m, idx) => {
    const val = currSum[m.key];
    const delta = calcDelta(val, prev.length ? prevSum[m.key] : 0, m.invertY);
    const isOn = activeMetrics.includes(m.key);
    return `
      <article class="kpi-card ${isOn ? "is-selected" : "is-muted"}" data-theme="${m.theme}" data-metric="${m.key}" title="クリックでグラフ表示を切り替え">
        <div class="kpi-top">
          <div class="kpi-icon" aria-hidden="true">${m.icon}</div>
          <div>
            <p class="kpi-label">${m.label}</p>
            <div class="kpi-value-row">
              <strong class="kpi-value">${m.format(val)}</strong>
              <span class="kpi-delta ${delta.isGood ? "" : "is-down"}">${delta.text}</span>
            </div>
          </div>
        </div>
        ${renderSparkline(current.map((r) => r[m.key]), m.stroke, idx, m.invertY)}
      </article>`;
  }).join("");

  grid.querySelectorAll(".kpi-card").forEach((card) => {
    card.addEventListener("click", () => toggleMetric(card.dataset.metric));
  });
}

function renderMetricToggles() {
  const wrap = document.getElementById("metricToggles");
  wrap.innerHTML = METRICS.map((m) => `
    <button class="metric-chip ${activeMetrics.includes(m.key) ? "is-on" : ""}" data-metric="${m.key}" style="--chip-color:${m.color}">
      <span class="metric-chip-dot"></span>
      <span>${m.shortLabel}</span>
    </button>`).join("");

  wrap.querySelectorAll(".metric-chip").forEach((btn) => {
    btn.addEventListener("click", () => toggleMetric(btn.dataset.metric));
  });
}

function renderLineChart(current, prev) {
  const svg = document.getElementById("lineChartSvg");
  const tooltip = document.getElementById("chartTooltip");
  const primary = METRICS.find((m) => m.key === activeMetrics[0]) || METRICS[0];
  const secondary = activeMetrics.length > 1 ? METRICS.find((m) => m.key === activeMetrics[1]) : null;

  const currSum = summarize(current);
  const prevSum = summarize(prev);
  const delta = calcDelta(currSum[primary.key], prev.length ? prevSum[primary.key] : 0, primary.invertY);
  document.getElementById("primaryMetricTotal").textContent = primary.format(currSum[primary.key]);
  const deltaEl = document.getElementById("primaryMetricDelta");
  deltaEl.textContent = delta.text;
  deltaEl.className = delta.isGood ? "trend-up" : "trend-down";
  document.getElementById("primaryMetricCompare").textContent =
    `表示中: ${activeMetrics.map((k) => METRICS.find((m) => m.key === k).shortLabel).join(" / ")}（${formatShortDate(current[0].date)} 〜 ${formatShortDate(current[current.length - 1].date)}）`;

  const W = 640;
  const H = 240;
  const pad = { top: 20, right: secondary ? 50 : 24, bottom: 32, left: 52 };
  const plotW = W - pad.left - pad.right;
  const plotH = H - pad.top - pad.bottom;

  const seriesData = activeMetrics.map((key) => {
    const meta = METRICS.find((m) => m.key === key);
    const vals = current.map((r) => r[key]);
    let min = Math.min(...vals);
    let max = Math.max(...vals);
    if (min === max) {
      min = Math.max(0, min - 1);
      max = max + 1;
    } else {
      const margin = (max - min) * 0.12;
      min = Math.max(0, min - margin);
      max = max + margin;
    }
    const pts = current.map((row, idx) => {
      const x = pad.left + (idx * plotW) / Math.max(current.length - 1, 1);
      const norm = (row[key] - min) / (max - min);
      const ratio = meta.invertY ? 1 - norm : norm;
      return { x, y: pad.top + plotH - ratio * plotH, value: row[key], date: row.date };
    });
    return { meta, min, max, pts };
  });

  const leftS = seriesData[0];
  const rightS = seriesData[1] || null;
  const gridHtml = [0, 0.33, 0.66, 1]
    .map((t) => {
      const y = pad.top + plotH - t * plotH;
      const lVal = leftS.meta.invertY ? leftS.max - t * (leftS.max - leftS.min) : leftS.min + t * (leftS.max - leftS.min);
      let rightLabel = "";
      if (rightS) {
        const rVal = rightS.meta.invertY ? rightS.max - t * (rightS.max - rightS.min) : rightS.min + t * (rightS.max - rightS.min);
        rightLabel = `<text x="${W - pad.right + 8}" y="${y + 4}" text-anchor="start" fill="${rightS.meta.color}" font-size="10.5" opacity="0.85">${rightS.meta.axisFormat(rVal)}</text>`;
      }
      return `
        <line x1="${pad.left}" y1="${y}" x2="${W - pad.right}" y2="${y}" stroke="rgba(165,163,194,0.14)" stroke-dasharray="3 4"/>
        <text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" fill="${leftS.meta.color}" font-size="10.5" opacity="0.9">${leftS.meta.axisFormat(lVal)}</text>
        ${rightLabel}`;
    })
    .join("");

  const step = Math.max(1, Math.ceil(current.length / 7));
  const xLabels = current
    .map((row, idx) => {
      if (idx !== 0 && idx !== current.length - 1 && idx % step !== 0) return "";
      const x = pad.left + (idx * plotW) / Math.max(current.length - 1, 1);
      return `<text x="${x}" y="${H - 8}" text-anchor="middle" fill="#8b88ab" font-size="11">${formatShortDate(row.date)}</text>`;
    })
    .join("");

  const linesHtml = seriesData
    .map((s, idx) => {
      const path = buildSmoothPath(s.pts);
      const area = idx === 0 ? `<path d="${path} L ${s.pts[s.pts.length - 1].x} ${pad.top + plotH} L ${s.pts[0].x} ${pad.top + plotH} Z" fill="url(#gscAreaGrad)"/>` : "";
      const last = s.pts[s.pts.length - 1];
      return `
        ${area}
        <path d="${path}" fill="none" stroke="${s.meta.color}" stroke-width="${idx === 0 ? 3 : 2.3}" stroke-linecap="round" filter="url(#lineGlow)"/>
        <circle cx="${last.x}" cy="${last.y}" r="4.5" fill="#fff" stroke="${s.meta.color}" stroke-width="2.5"/>`;
    })
    .join("");

  const bandW = plotW / Math.max(current.length, 1);
  const hoverBands = current
    .map((_, idx) => {
      const x = pad.left + (idx * plotW) / Math.max(current.length - 1, 1);
      return `<rect class="hover-band" data-idx="${idx}" x="${x - bandW / 2}" y="${pad.top}" width="${Math.max(bandW, 10)}" height="${plotH}" fill="transparent" style="cursor:crosshair"/>`;
    })
    .join("");

  svg.innerHTML = `
    <defs>
      <linearGradient id="gscAreaGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${leftS.meta.color}" stop-opacity="0.34"/>
        <stop offset="100%" stop-color="${leftS.meta.color}" stop-opacity="0.01"/>
      </linearGradient>
      <filter id="lineGlow" x="-10%" y="-20%" width="120%" height="140%">
        <feGaussianBlur stdDeviation="2.8" result="blur"/>
        <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
      </filter>
    </defs>
    ${gridHtml}
    ${linesHtml}
    <line id="hoverGuide" x1="0" y1="${pad.top}" x2="0" y2="${pad.top + plotH}" stroke="rgba(255,255,255,0.28)" stroke-dasharray="3 3" visibility="hidden"/>
    ${xLabels}
    ${hoverBands}
  `;

  const guide = document.getElementById("hoverGuide");
  svg.querySelectorAll(".hover-band").forEach((band) => {
    const idx = Number(band.dataset.idx);
    band.addEventListener("mouseenter", () => {
      const row = current[idx];
      const x = pad.left + (idx * plotW) / Math.max(current.length - 1, 1);
      guide.setAttribute("x1", x);
      guide.setAttribute("x2", x);
      guide.setAttribute("visibility", "visible");

      const lines = activeMetrics
        .map((k) => {
          const m = METRICS.find((item) => item.key === k);
          return `<div style="display:flex;justify-content:space-between;gap:14px;"><span style="color:${m.color}">● ${m.shortLabel}</span><strong>${m.format(row[k])}</strong></div>`;
        })
        .join("");

      tooltip.hidden = false;
      tooltip.innerHTML = `<div style="font-weight:700;margin-bottom:4px;color:#e2e8f0">${row.date}</div>${lines}`;
      tooltip.style.left = `${Math.min(84, Math.max(16, (x / W) * 100))}%`;
      tooltip.style.top = `18%`;
    });
  });
}

function renderDonut() {
  const svg = document.getElementById("donutSvg");
  const legend = document.getElementById("trafficLegend");
  const total = state.devices.reduce((s, d) => s + d.clicks, 0) || 1;
  document.getElementById("donutTotal").textContent = total >= 1000 ? `${(total / 1000).toFixed(1)}K` : total.toLocaleString("ja-JP");

  const r = 64;
  const c = 2 * Math.PI * r;
  let offset = 0;

  svg.innerHTML = state.devices
    .map((item, idx) => {
      const len = ((item.clicks / total) * 100 / 100) * c;
      const seg = `<circle class="donut-seg" data-idx="${idx}" cx="90" cy="90" r="${r}" fill="none" stroke="${item.color}" stroke-width="20" stroke-dasharray="${len} ${c - len}" stroke-dashoffset="${-offset}" style="transition:opacity 0.2s, stroke-width 0.2s"/>`;
      offset += len;
      return seg;
    })
    .join("");

  legend.innerHTML = state.devices
    .map((item, idx) => `
      <li class="legend-item" data-idx="${idx}">
        <span class="legend-label"><span class="legend-dot" style="background:${item.color}"></span>${item.label}</span>
        <span class="legend-pct">${Math.round((item.clicks / total) * 100)}%</span>
      </li>`)
    .join("");

  const segs = svg.querySelectorAll(".donut-seg");
  legend.querySelectorAll(".legend-item").forEach((row) => {
    const target = Number(row.dataset.idx);
    row.addEventListener("mouseenter", () => {
      segs.forEach((s, i) => {
        s.style.opacity = i === target ? "1" : "0.3";
        s.style.strokeWidth = i === target ? "23" : "20";
      });
    });
    row.addEventListener("mouseleave", () => {
      segs.forEach((s) => {
        s.style.opacity = "1";
        s.style.strokeWidth = "20";
      });
    });
  });
}

function renderQueries() {
  const list = document.getElementById("queryList");
  const items = showAllQueries ? state.queries.slice(0, 8) : state.queries.slice(0, 3);
  list.innerHTML = items
    .map(
      (q, i) => `
      <li class="video-item query-item">
        <div class="query-rank">#${i + 1}</div>
        <div>
          <p class="video-title" title="${q.query}">${q.query}</p>
          <p class="video-date">表示 ${q.impressions.toLocaleString("ja-JP")} ・ 順位 ${q.position.toFixed(1)}位</p>
        </div>
        <div class="video-stats">
          <span class="video-views">${q.clicks.toLocaleString("ja-JP")}</span>
          <span class="video-delta">CTR ${q.ctr.toFixed(1)}%</span>
        </div>
      </li>`
    )
    .join("");
}

function renderInsight(current) {
  const best = current.reduce((a, b) => (b.clicks > a.clicks ? b : a), current[0]);
  const avgClicks = current.reduce((s, r) => s + r.clicks, 0) / current.length;
  const lift = avgClicks > 0 ? Math.round(((best.clicks - avgClicks) / avgClicks) * 100) : 0;
  document.getElementById("insightTitle").textContent = `${best.date} が最高クリック（${best.clicks.toLocaleString("ja-JP")}件） ⚡`;
  document.getElementById("insightDesc").textContent = state.isLive
    ? `期間平均より +${lift}% 高いクリック数を記録しました（${state.siteUrl}）。`
    : `期間平均より +${lift}% 高いクリック数を記録しました。Googleで接続すると実データに自動で切り替わります。`;
}

function renderAll() {
  const { current, prev } = getFilteredRange();
  const badge = document.getElementById("sourceBadge");
  const connected = GscApi.isConnected();

  badge.textContent = state.isLive ? "GSC 自動連携" : "サンプル";
  badge.classList.toggle("is-live", state.isLive);
  document.getElementById("resetDataBtn").hidden = !state.isLive;
  document.getElementById("refreshApiBtn").hidden = !connected;
  document.getElementById("googleConnectLabel").textContent = connected ? "最新データを取得" : "GASで連携";
  document.getElementById("insightConnectBtn").textContent = connected ? "最新データ取得" : "GAS設定を開く";
  document.getElementById("dataSourceSubtitle").textContent = state.isLive
    ? `${state.siteUrl} の検索パフォーマンスを表示中（全${state.daily.length}日分・自動取得）`
    : "サンプルデータを表示中 — 左下の「設定 → GAS設定」から自動取得を設定できます。";

  document.getElementById("dateRangeLabel").textContent =
    `${formatShortDate(current[0].date)} - ${formatShortDate(current[current.length - 1].date)}`;

  renderKpis(current, prev);
  renderMetricToggles();
  renderLineChart(current, prev);
  renderDonut();
  renderQueries();
  renderInsight(current);
}

function init() {
  renderAll();

  const svg = document.getElementById("lineChartSvg");
  svg.addEventListener("mouseleave", () => {
    const guide = document.getElementById("hoverGuide");
    if (guide) guide.setAttribute("visibility", "hidden");
    document.getElementById("chartTooltip").hidden = true;
  });

  const periodSelect = document.getElementById("periodSelect");
  periodSelect.addEventListener("change", (e) => {
    currentPeriod = e.target.value;
    renderAll();
  });

  document.getElementById("dateRangeBtn").addEventListener("click", () => {
    const order = ["7", "28", "all"];
    currentPeriod = order[(order.indexOf(currentPeriod) + 1) % order.length];
    periodSelect.value = currentPeriod;
    renderAll();
  });

  const handleConnect = () => {
    if (GscApi.isConfigured()) {
      syncSiteData(GscApi.loadConfig().siteUrl || state.siteUrl || "").catch((e) => showToast(e.message));
    } else {
      openApiModal();
    }
  };

  document.getElementById("googleConnectBtn").addEventListener("click", handleConnect);
  document.getElementById("insightConnectBtn").addEventListener("click", handleConnect);
  document.getElementById("refreshApiBtn").addEventListener("click", () => {
    syncSiteData(GscApi.loadConfig().siteUrl || state.siteUrl || "").catch((e) => showToast(e.message));
  });

  document.getElementById("siteSelect").addEventListener("change", (e) => {
    syncSiteData(e.target.value).catch((err) => showToast(err.message));
  });

  document.getElementById("apiSettingsBtn").addEventListener("click", openApiModal);
  document.getElementById("closeModalBtn").addEventListener("click", closeApiModal);
  document.getElementById("cancelModalBtn").addEventListener("click", closeApiModal);
  document.getElementById("saveAndConnectBtn").addEventListener("click", () => {
    const gasUrl = document.getElementById("gasUrlInput").value.trim();
    const apiToken = document.getElementById("gasTokenInput").value.trim();
    const ga4Raw = (document.getElementById("ga4PropertyIdInput")?.value || "").trim().replace(/^properties\//i, "");
    if (!gasUrl || !/^https:\/\/script\.google\.com\//i.test(gasUrl)) {
      showToast("正しい GAS ウェブアプリ URL（https://script.google.com/...）を入力してください");
      return;
    }
    if (ga4Raw && !/^\d+$/.test(ga4Raw)) {
      showToast("GA4 プロパティIDは数字のみで入力してください（G-XXXXの測定IDではなく数字ID）");
      return;
    }
    GscApi.saveConfig({ gasUrl, apiToken });
    if (typeof Ga4RealtimeWidget !== "undefined") {
      Ga4RealtimeWidget.saveConfig({ propertyId: ga4Raw });
      Ga4RealtimeWidget.refresh(false);
    }
    closeApiModal();
    connectGoogle();
  });

  // GAS設定済みなら起動時にバックグラウンドで自動最新取得
  if (GscApi.isConfigured()) {
    const cfg = GscApi.loadConfig();
    syncSiteData(cfg.siteUrl || state.siteUrl || "", true).catch((err) => {
      console.warn("GSC auto-sync failed:", err);
    });
  }

  document.getElementById("resetDataBtn").addEventListener("click", () => {
    GscApi.disconnect();
    availableSites = [];
    renderSiteSelector();
    localStorage.removeItem(STORAGE_KEY);
    state = createSampleData();
    renderAll();
    showToast("サンプルデータに戻しました");
  });

  document.getElementById("viewAllBtn").addEventListener("click", () => {
    showAllQueries = !showAllQueries;
    renderQueries();
  });
}

document.addEventListener("DOMContentLoaded", init);
