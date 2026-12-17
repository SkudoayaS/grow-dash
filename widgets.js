// ウィジェット管理モジュール（追加・削除・復元・並び替え・自由リサイズ・保存）
const WidgetManager = (() => {
  const LAYOUT_KEY = "growdash_layout_v1";
  const DASHBOARDS_KEY = "growdash_dashboards_v1";
  const PIN_HASH_KEY = "growdash_pin_hash_v1";
  const PIN_UNLOCK_UNTIL_KEY = "growdash_pin_unlock_until_v1";
  const PIN_UNLOCK_DURATION_MS = 15 * 60 * 1000;
  const MEMO_KEY = "growdash_widget_memo_v1";
  const LINKS_KEY = "growdash_widget_links_v1";

  const MIN_COL_SPAN = 2;
  const MAX_COL_SPAN = 12;
  const ROW_UNIT = 40;
  const GRID_GAP = 18;
  const ROW_PITCH = ROW_UNIT + GRID_GAP;
  const MIN_ROW_SPAN = 2;
  const MAX_ROW_SPAN = 36;
  const MIN_HEIGHT = ROW_UNIT * MIN_ROW_SPAN + GRID_GAP * (MIN_ROW_SPAN - 1);
  const MAX_HEIGHT = ROW_UNIT * MAX_ROW_SPAN + GRID_GAP * (MAX_ROW_SPAN - 1);
  const MAX_UNDO_STACK = 20;

  function heightToRowSpan(px) {
    if (!px || !Number.isFinite(Number(px))) return null;
    return clamp(Math.round((Number(px) + GRID_GAP) / ROW_PITCH), MIN_ROW_SPAN, MAX_ROW_SPAN);
  }

  function rowSpanToHeight(rs) {
    const span = clamp(Number(rs) || MIN_ROW_SPAN, MIN_ROW_SPAN, MAX_ROW_SPAN);
    return span * ROW_UNIT + (span - 1) * GRID_GAP;
  }

  const SIZE_PRESETS = [
    { id: "xs", label: "極小 (2列×2行)", colSpan: 2, rowSpan: 2 },
    { id: "compact", label: "コンパクト (3列×3行)", colSpan: 3, rowSpan: 3 },
    { id: "sm", label: "小 (4列×4行)", colSpan: 4, rowSpan: 4 },
    { id: "md", label: "標準 (6列×6行)", colSpan: 6, rowSpan: 6 },
    { id: "wide-slim", label: "横長スリム (12列×3行)", colSpan: 12, rowSpan: 3 },
    { id: "wide-md", label: "横長標準 (12列×5行)", colSpan: 12, rowSpan: 5 },
    { id: "tall-slim", label: "縦長・細 (3列×10行)", colSpan: 3, rowSpan: 10 },
    { id: "tall-md", label: "縦長・中 (4列×12行)", colSpan: 4, rowSpan: 12 },
    { id: "tall-long", label: "縦長・ロング (6列×16行)", colSpan: 6, rowSpan: 16 },
    { id: "lg", label: "大 (8列×9行)", colSpan: 8, rowSpan: 9 },
    { id: "xl", label: "特大ワイド (12列×12行)", colSpan: 12, rowSpan: 12 },
    { id: "xxl", label: "超特大 (12列×18行)", colSpan: 12, rowSpan: 18 },
    { id: "auto", label: "初期サイズに戻す", colSpan: null, rowSpan: null },
  ];

  const REGISTRY = [
    {
      id: "gsc-kpis",
      title: "GSC KPIカード（4指標）",
      desc: "クリック数・表示回数・平均CTR・掲載順位のサマリー",
      category: "Search Console",
      defaultColSpan: 12,
      minColSpan: MIN_COL_SPAN,
      defaultRowSpan: 3,
      defaultHeight: null,
      defaultVisible: true,
    },
    {
      id: "gsc-chart",
      title: "検索パフォーマンス推移",
      desc: "日別のクリック数・表示回数・CTR・順位の折れ線グラフ",
      category: "Search Console",
      defaultColSpan: 8,
      minColSpan: MIN_COL_SPAN,
      defaultRowSpan: 7,
      defaultHeight: null,
      defaultVisible: true,
    },
    {
      id: "gsc-devices",
      title: "デバイス別クリック",
      desc: "モバイル・PC・タブレットの割合ドーナツチャート",
      category: "Search Console",
      defaultColSpan: 4,
      minColSpan: MIN_COL_SPAN,
      defaultRowSpan: 7,
      defaultHeight: null,
      defaultVisible: true,
    },
    {
      id: "gsc-insight",
      title: "サーチインサイト",
      desc: "期間内の最高クリック日と平均比のハイライト",
      category: "Search Console",
      defaultColSpan: 8,
      minColSpan: MIN_COL_SPAN,
      defaultRowSpan: 3,
      defaultHeight: null,
      defaultVisible: true,
    },
    {
      id: "gsc-queries",
      title: "上位の検索クエリ",
      desc: "クリック数の多い検索キーワード一覧",
      category: "Search Console",
      defaultColSpan: 4,
      minColSpan: MIN_COL_SPAN,
      defaultRowSpan: 6,
      defaultHeight: null,
      defaultVisible: true,
    },
    {
      id: "memo-pad",
      title: "クイックメモ",
      desc: "改善アイデアや気づきを自動保存できるメモ帳",
      category: "ツール",
      defaultColSpan: 6,
      minColSpan: MIN_COL_SPAN,
      defaultRowSpan: 5,
      defaultHeight: 240,
      defaultVisible: false,
    },
    {
      id: "quick-links",
      title: "クイックリンク集",
      desc: "よく使う管理画面やサイトを登録できるリンク集",
      category: "ツール",
      defaultColSpan: 6,
      minColSpan: MIN_COL_SPAN,
      defaultRowSpan: 5,
      defaultHeight: 240,
      defaultVisible: false,
    },
    {
      id: "video-gallery",
      title: "動画管理（サムネイルタイル）",
      desc: "動画URLからサムネイルとタイトルを自動抽出してタイル表示・タグ管理",
      category: "動画管理",
      defaultColSpan: 12,
      minColSpan: MIN_COL_SPAN,
      defaultRowSpan: 12,
      defaultHeight: null,
      defaultVisible: false,
    },
    {
      id: "url-gallery",
      title: "URLライブラリ（タイル式）",
      desc: "Webサイトや記事のURLをOGPサムネイル付きタイルで保存・フォルダ／カテゴリー管理",
      category: "ツール",
      defaultColSpan: 12,
      minColSpan: MIN_COL_SPAN,
      defaultRowSpan: 12,
      defaultHeight: null,
      defaultVisible: false,
    },
    {
      id: "ga4-realtime",
      title: "GA4 リアルタイムマップ",
      desc: "直近30分のリアルタイム訪問者数とアクセス地域をダーク地図で表示",
      category: "Google Analytics",
      defaultColSpan: 6,
      minColSpan: MIN_COL_SPAN,
      defaultRowSpan: 7,
      defaultHeight: 400,
      defaultVisible: false,
    },
    {
      id: "ai-rss-digest",
      title: "AI ニュースダイジェスト（RSS）",
      desc: "登録したRSSフィードの新着記事を取得し、Geminiで3行要約＆重要度整理",
      category: "AI",
      defaultColSpan: 6,
      minColSpan: MIN_COL_SPAN,
      defaultRowSpan: 8,
      defaultHeight: null,
      defaultVisible: false,
    },
    {
      id: "ai-site-monitor",
      title: "サイト死活＆変化 AI チェック",
      desc: "登録サイトのHTTPステータス・応答速度・タイトル変化を監視し、異常時にAIが原因診断",
      category: "AI",
      defaultColSpan: 6,
      minColSpan: MIN_COL_SPAN,
      defaultRowSpan: 7,
      defaultHeight: null,
      defaultVisible: false,
    },
    {
      id: "ai-habit-tracker",
      title: "習慣トラッカー × AI フィードバック",
      desc: "直近7日間の習慣チェック＆連続記録を管理し、AIが続くコツと崩れやすい曜日を分析",
      category: "AI",
      defaultColSpan: 6,
      minColSpan: MIN_COL_SPAN,
      defaultRowSpan: 8,
      defaultHeight: null,
      defaultVisible: false,
    },
    {
      id: "ai-read-coach",
      title: "あとで読む消化コーチ",
      desc: "URLライブラリの未読記事からAIが「今日読むべき1本」と読む理由を推薦・読了管理",
      category: "AI",
      defaultColSpan: 6,
      minColSpan: MIN_COL_SPAN,
      defaultRowSpan: 7,
      defaultHeight: null,
      defaultVisible: false,
    },
    {
      id: "ai-idea-gacha",
      title: "アイデアガチャ（過去メモ再発見）",
      desc: "過去のクイックメモ・保存URL・動画からランダム抽出し、AIが今活かす新アイデアを提案",
      category: "AI",
      defaultColSpan: 6,
      minColSpan: MIN_COL_SPAN,
      defaultRowSpan: 7,
      defaultHeight: null,
      defaultVisible: false,
    },
    {
      id: "ai-thinking-board",
      title: "AI 思考ボード（壁打ち・意思決定）",
      desc: "タブ切替で「3視点の壁打ち・ブレスト」と「選択肢の意思決定マトリクス」を実行",
      category: "AI",
      defaultColSpan: 6,
      minColSpan: MIN_COL_SPAN,
      defaultRowSpan: 9,
      defaultHeight: null,
      defaultVisible: false,
    },
    {
      id: "ai-usage-monitor",
      title: "AI 使用量モニター（Gemini / ChatGPT）",
      desc: "Gemini APIの回数・トークン・推定コスト自動集計と、ChatGPT（API自動取得＆手動トラッカー）を一元管理",
      category: "AI",
      defaultColSpan: 12,
      minColSpan: MIN_COL_SPAN,
      defaultRowSpan: 7,
      defaultHeight: null,
      defaultVisible: false,
    },
  ];

  const DEFAULT_LINKS = [
    { title: "Google Search Console", url: "https://search.google.com/search-console" },
    { title: "Google Cloud Console", url: "https://console.cloud.google.com/" },
  ];

  let store = { activeId: "", dashboards: [], folders: [] };
  let layout = [];
  let undoStack = [];
  let isEditMode = false;
  let draggingDashId = null;
  let draggingDashFolderId = null;
  let dashModalMode = { type: "create", targetId: null };
  let pinRelockTimer = null;
  let activeGridInteraction = null;

  function getSavedPinHash() {
    try {
      return localStorage.getItem(PIN_HASH_KEY) || "";
    } catch {
      return "";
    }
  }

  function hasPin() {
    return Boolean(getSavedPinHash());
  }

  function getPinUnlockUntil() {
    try {
      return Number(localStorage.getItem(PIN_UNLOCK_UNTIL_KEY) || 0) || 0;
    } catch {
      return 0;
    }
  }

  function isPinSessionUnlocked() {
    return getPinUnlockUntil() > Date.now();
  }

  function schedulePinRelockTimer() {
    clearTimeout(pinRelockTimer);
    pinRelockTimer = null;
    const remaining = getPinUnlockUntil() - Date.now();
    if (remaining <= 0) return;
    pinRelockTimer = setTimeout(() => {
      clearPinSession();
      renderSettingsModal();
      applyLayout();
      notify("15分経過したため、鍵付きダッシュボードを再ロックしました");
    }, remaining + 200);
  }

  function unlockPinSession() {
    const until = Date.now() + PIN_UNLOCK_DURATION_MS;
    try {
      localStorage.setItem(PIN_UNLOCK_UNTIL_KEY, String(until));
    } catch {
      // 無視
    }
    schedulePinRelockTimer();
  }

  function clearPinSession() {
    clearTimeout(pinRelockTimer);
    pinRelockTimer = null;
    try {
      localStorage.removeItem(PIN_UNLOCK_UNTIL_KEY);
    } catch {
      // 無視
    }
  }

  async function hashPin(pin) {
    const text = `growdash-pin:${pin}`;
    if (window.crypto?.subtle) {
      const buf = await window.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
      return Array.from(new Uint8Array(buf))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    }
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return `fnv-${(h >>> 0).toString(16)}`;
  }

  async function verifyPin(pin) {
    const saved = getSavedPinHash();
    if (!saved) return false;
    return (await hashPin(pin)) === saved;
  }

  function isDashboardLocked(dash) {
    return Boolean(dash && dash.locked && hasPin() && !isPinSessionUnlocked());
  }

  function getDef(id) {
    return REGISTRY.find((r) => r.id === id);
  }

  function createDefaultLayout(allHidden = false) {
    const items = REGISTRY.map((r) => ({
      id: r.id,
      visible: allHidden ? false : r.defaultVisible,
      colSpan: r.defaultColSpan,
      rowSpan: r.defaultRowSpan || heightToRowSpan(r.defaultHeight) || 5,
      col: null,
      row: null,
      height: r.defaultHeight,
      customTitle: "",
      hideTitle: false,
    }));
    ensureGridPositions(items);
    return items;
  }

  function normalizeLayout(rawLayout) {
    if (!Array.isArray(rawLayout) || !rawLayout.length) return createDefaultLayout();
    const seen = new Set();
    const merged = [];
    rawLayout.forEach((item) => {
      const def = getDef(item.id);
      if (!def || seen.has(item.id)) return;
      seen.add(item.id);
      const colSpan = clamp(Number(item.colSpan) || def.defaultColSpan, def.minColSpan, MAX_COL_SPAN);
      const rawRowSpan = Number(item.rowSpan);
      const rowSpan =
        Number.isFinite(rawRowSpan) && rawRowSpan >= MIN_ROW_SPAN
          ? clamp(Math.round(rawRowSpan), MIN_ROW_SPAN, MAX_ROW_SPAN)
          : heightToRowSpan(item.height) || def.defaultRowSpan || 5;
      const rawCol = Number(item.col);
      const rawRow = Number(item.row);
      const hasCoords = Number.isFinite(rawCol) && rawCol >= 1 && Number.isFinite(rawRow) && rawRow >= 1;
      merged.push({
        id: item.id,
        visible: Boolean(item.visible),
        colSpan,
        rowSpan,
        col: hasCoords ? clamp(Math.round(rawCol), 1, MAX_COL_SPAN - colSpan + 1) : null,
        row: hasCoords ? Math.max(1, Math.round(rawRow)) : null,
        height: item.height ? clamp(Number(item.height), MIN_HEIGHT, MAX_HEIGHT) : null,
        customTitle: typeof item.customTitle === "string" ? item.customTitle : "",
        hideTitle: Boolean(item.hideTitle),
      });
    });
    REGISTRY.forEach((def) => {
      if (!seen.has(def.id)) {
        merged.push({
          id: def.id,
          visible: def.defaultVisible,
          colSpan: def.defaultColSpan,
          rowSpan: def.defaultRowSpan || heightToRowSpan(def.defaultHeight) || 5,
          col: null,
          row: null,
          height: def.defaultHeight,
          customTitle: "",
          hideTitle: false,
        });
      }
    });
    ensureGridPositions(merged);
    return merged;
  }

  // --- 2D グリッド配置エンジン ---
  function isDesktopGrid() {
    return window.innerWidth > 960;
  }

  function rectsOverlap(a, b) {
    return (
      a.col < b.col + b.colSpan &&
      a.col + a.colSpan > b.col &&
      a.row < b.row + b.rowSpan &&
      a.row + a.rowSpan > b.row
    );
  }

  function findFirstFreeSpot(colSpan, rowSpan, placed, preferredCol = 1, startRow = 1) {
    const maxCol = MAX_COL_SPAN - colSpan + 1;
    const prefCol = clamp(preferredCol || 1, 1, maxCol);
    for (let r = Math.max(1, startRow); r < 400; r++) {
      // まず優先列をチェック、次に1列目から走査
      if (preferredCol) {
        const cand = { col: prefCol, row: r, colSpan, rowSpan };
        if (!placed.some((p) => rectsOverlap(cand, p))) return { col: prefCol, row: r };
      }
      for (let c = 1; c <= maxCol; c++) {
        const cand = { col: c, row: r, colSpan, rowSpan };
        if (!placed.some((p) => rectsOverlap(cand, p))) return { col: c, row: r };
      }
    }
    return { col: 1, row: 1 };
  }

  function ensureGridPositions(list) {
    const placed = [];
    // すでに座標が確定している可視アイテムを先に配置
    list.forEach((item) => {
      const def = getDef(item.id);
      if (!item.rowSpan || item.rowSpan < MIN_ROW_SPAN) {
        item.rowSpan = heightToRowSpan(item.height) || def?.defaultRowSpan || 5;
      }
      if (!item.visible) return;
      if (item.col && item.row) {
        item.col = clamp(item.col, 1, MAX_COL_SPAN - item.colSpan + 1);
        item.row = Math.max(1, item.row);
        if (!placed.some((p) => rectsOverlap(item, p))) {
          placed.push(item);
        } else {
          // 既存データに重複があれば下へずらして解消
          const spot = findFirstFreeSpot(item.colSpan, item.rowSpan, placed, item.col, item.row);
          item.col = spot.col;
          item.row = spot.row;
          placed.push(item);
        }
      }
    });
    // 未配置の可視アイテムを順番に空き位置へパッキング
    list.forEach((item) => {
      if (!item.visible) return;
      if (item.col && item.row) return;
      const spot = findFirstFreeSpot(item.colSpan, item.rowSpan, placed, 0, 1);
      item.col = spot.col;
      item.row = spot.row;
      placed.push(item);
    });
  }

  function resolveCollisions(anchorId, list = layout) {
    const visible = list.filter((w) => w.visible && w.col && w.row);
    const anchor = visible.find((w) => w.id === anchorId);
    if (!anchor) return;
    const queue = [anchor];
    let guard = 0;
    while (queue.length && guard < 400) {
      guard++;
      const cur = queue.shift();
      for (const other of visible) {
        if (other.id === cur.id) continue;
        if (rectsOverlap(cur, other)) {
          other.row = cur.row + cur.rowSpan;
          queue.push(other);
        }
      }
    }
  }

  function sortLayoutByGrid(list = layout) {
    const visible = list
      .filter((w) => w.visible)
      .sort((a, b) => (a.row || 999) - (b.row || 999) || (a.col || 999) - (b.col || 999));
    const hidden = list.filter((w) => !w.visible);
    list.length = 0;
    visible.forEach((w) => list.push(w));
    hidden.forEach((w) => list.push(w));
  }

  function pushUndoSnapshot() {
    undoStack.push(layout.map((item) => ({ ...item })));
    if (undoStack.length > MAX_UNDO_STACK) undoStack.shift();
    updateUndoButton();
  }

  function updateUndoButton() {
    const btn = document.getElementById("layoutUndoBtn");
    if (btn) btn.disabled = undoStack.length === 0;
  }

  function undoLayout() {
    if (!undoStack.length) {
      notify("これ以上戻せる履歴がありません");
      return;
    }
    layout = undoStack.pop();
    updateUndoButton();
    saveLayout();
    applyLayout();
    notify("直前のレイアウトに戻しました");
  }

  function compactLayout() {
    const visible = layout.filter((w) => w.visible);
    if (!visible.length) return;
    pushUndoSnapshot();
    ensureGridPositions(layout);
    const ordered = [...visible].sort((a, b) => a.row - b.row || a.col - b.col);
    const placed = [];
    ordered.forEach((item) => {
      let bestRow = 1;
      while (bestRow < item.row) {
        const cand = { col: item.col, row: bestRow, colSpan: item.colSpan, rowSpan: item.rowSpan };
        if (!placed.some((p) => rectsOverlap(cand, p))) break;
        bestRow++;
      }
      item.row = bestRow;
      placed.push(item);
    });
    sortLayoutByGrid();
    saveLayout();
    applyLayout();
    notify("空きスペースを詰めて整列しました");
  }

  function getCanvasGridMetrics(canvas) {
    const rect = canvas.getBoundingClientRect();
    const colWidth = (rect.width - GRID_GAP * (MAX_COL_SPAN - 1)) / MAX_COL_SPAN;
    return {
      rect,
      colWidth,
      colPitch: colWidth + GRID_GAP,
      rowPitch: ROW_PITCH,
    };
  }

  function ensureGridGuideOverlay(canvas) {
    let overlay = canvas.querySelector(":scope > .grid-guide-overlay");
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.className = "grid-guide-overlay";
      overlay.setAttribute("aria-hidden", "true");
      overlay.innerHTML = Array.from({ length: MAX_COL_SPAN }, () => `<span class="grid-guide-col"></span>`).join("");
      canvas.prepend(overlay);
    }
    return overlay;
  }

  function updateCanvasGridRows(canvas, extraMinRows = 0) {
    if (!canvas) return;
    const maxEndRow = layout.reduce((acc, w) => {
      if (!w.visible || !w.row) return acc;
      return Math.max(acc, w.row + (w.rowSpan || 5) - 1);
    }, 0);
    const minRows = isEditMode
      ? Math.max(12, maxEndRow + 4, extraMinRows)
      : Math.max(1, maxEndRow);
    if (isEditMode && isDesktopGrid()) {
      canvas.style.minHeight = `${rowSpanToHeight(minRows)}px`;
    } else {
      canvas.style.minHeight = "";
    }
  }

  function showGridGhost(canvas, col, row, colSpan, rowSpan) {
    let ghost = canvas.querySelector(":scope > .grid-drop-ghost");
    if (!ghost) {
      ghost = document.createElement("div");
      ghost.className = "grid-drop-ghost";
      ghost.innerHTML = `<span class="grid-drop-ghost-label"></span>`;
      canvas.appendChild(ghost);
    }
    ghost.style.gridColumn = `${col} / span ${colSpan}`;
    ghost.style.gridRow = `${row} / span ${rowSpan}`;
    const label = ghost.querySelector(".grid-drop-ghost-label");
    if (label) {
      label.textContent = `列 ${col}〜${col + colSpan - 1}（${colSpan}列） · 行 ${row}〜${row + rowSpan - 1}（${rowSpan}行）`;
    }
    return ghost;
  }

  function removeGridGhost(canvas) {
    canvas?.querySelector(":scope > .grid-drop-ghost")?.remove();
  }

  function loadStore() {
    try {
      const raw = localStorage.getItem(DASHBOARDS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed?.dashboards) && parsed.dashboards.length) {
          const folders = Array.isArray(parsed.folders)
            ? parsed.folders
                .filter((f) => f && f.id && String(f.name || "").trim())
                .map((f) => ({
                  id: String(f.id),
                  name: String(f.name).trim(),
                  collapsed: Boolean(f.collapsed),
                }))
            : [];
          const folderIdSet = new Set(folders.map((f) => f.id));
          const dashboards = parsed.dashboards.map((d, idx) => ({
            id: d.id || `dash-${idx + 1}`,
            name: String(d.name || `ダッシュボード ${idx + 1}`).trim() || `ダッシュボード ${idx + 1}`,
            locked: Boolean(d.locked),
            folderId: d.folderId && folderIdSet.has(d.folderId) ? String(d.folderId) : "",
            layout: normalizeLayout(d.layout),
          }));
          const activeExists = dashboards.some((d) => d.id === parsed.activeId);
          return {
            activeId: activeExists ? parsed.activeId : dashboards[0].id,
            dashboards,
            folders,
          };
        }
      }
    } catch {
      // フォールバック
    }

    // 既存の単一レイアウト設定があれば初回移行
    let initialLayout = createDefaultLayout();
    try {
      const legacy = localStorage.getItem(LAYOUT_KEY);
      if (legacy) initialLayout = normalizeLayout(JSON.parse(legacy));
    } catch {
      // 無視
    }
    return {
      activeId: "dash-main",
      dashboards: [{ id: "dash-main", name: "メインダッシュボード", locked: false, folderId: "", layout: initialLayout }],
      folders: [],
    };
  }

  function getActiveDashboard() {
    return store.dashboards.find((d) => d.id === store.activeId) || store.dashboards[0];
  }

  function saveLayout() {
    const active = getActiveDashboard();
    if (active) active.layout = layout;
    try {
      localStorage.setItem(DASHBOARDS_KEY, JSON.stringify(store));
    } catch {
      // 無視
    }
  }

  function renderDashRowHtml(d, canDelete) {
    const isActive = d.id === store.activeId;
    return `
      <div class="nav-dash-row ${isActive ? "is-active" : ""}" data-dash-id="${escapeAttr(d.id)}" draggable="true">
        <button type="button" class="nav-item ${isActive ? "is-active" : ""}" data-select-dash="${escapeAttr(d.id)}" title="ドラッグで並び替え・フォルダ移動 / ダブルクリックで名前変更">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>
          <span class="nav-dash-name">${d.locked && hasPin() ? "🔒 " : ""}${escapeHtml(d.name)}</span>
        </button>
        <div class="nav-dash-actions">
          <button type="button" class="nav-mini-btn" data-rename-dash="${escapeAttr(d.id)}" title="名前・フォルダを変更" aria-label="名前・フォルダを変更">✎</button>
          ${canDelete ? `<button type="button" class="nav-mini-btn is-danger" data-delete-dash="${escapeAttr(d.id)}" title="削除" aria-label="削除">✕</button>` : ""}
        </div>
      </div>`;
  }

  function renderDashboardNav() {
    const nav = document.getElementById("dashboardNavList");
    const heading = document.getElementById("dashboardHeading");
    const mobileTitle = document.getElementById("mobileDashTitle");
    const active = getActiveDashboard();
    if (heading && active) heading.textContent = active.name;
    if (mobileTitle && active) mobileTitle.textContent = active.name;
    if (active) document.title = `${active.name} - GROW DASH`;
    if (!nav) return;

    const canDelete = store.dashboards.length > 1;
    const folders = Array.isArray(store.folders) ? store.folders : [];
    const rootDashboards = store.dashboards.filter((d) => !d.folderId);

    const parts = [];

    if (rootDashboards.length) {
      parts.push(
        `<div class="nav-root-dropzone" data-folder-drop="">${rootDashboards.map((d) => renderDashRowHtml(d, canDelete)).join("")}</div>`
      );
    } else if (folders.length) {
      parts.push(`<div class="nav-root-dropzone is-empty" data-folder-drop="">ここにドロップでフォルダ外へ移動</div>`);
    }

    folders.forEach((f, idx) => {
      const children = store.dashboards.filter((d) => d.folderId === f.id);
      const hasActive = children.some((d) => d.id === store.activeId);
      const canMoveUp = idx > 0;
      const canMoveDown = idx < folders.length - 1;
      parts.push(`
        <div class="nav-folder-group ${f.collapsed ? "is-collapsed" : ""} ${hasActive ? "has-active" : ""}" data-dash-folder-id="${escapeAttr(f.id)}">
          <div class="nav-folder-head" data-folder-drop="${escapeAttr(f.id)}" draggable="true" data-drag-folder-id="${escapeAttr(f.id)}">
            <button type="button" class="nav-folder-toggle" data-toggle-dash-folder="${escapeAttr(f.id)}" title="クリックで開閉 / ドラッグでフォルダ並べ替え">
              <span class="nav-folder-grip" aria-hidden="true">⠿</span>
              <span class="nav-folder-caret" aria-hidden="true">${f.collapsed ? "▸" : "▾"}</span>
              <span class="nav-folder-icon" aria-hidden="true">${f.collapsed ? "📁" : "📂"}</span>
              <span class="nav-folder-name">${escapeHtml(f.name)}</span>
              <span class="nav-folder-count">${children.length}</span>
            </button>
            <div class="nav-dash-actions nav-folder-actions">
              ${canMoveUp ? `<button type="button" class="nav-mini-btn" data-move-folder-up="${escapeAttr(f.id)}" title="フォルダを上へ移動" aria-label="上へ移動">↑</button>` : ""}
              ${canMoveDown ? `<button type="button" class="nav-mini-btn" data-move-folder-down="${escapeAttr(f.id)}" title="フォルダを下へ移動" aria-label="下へ移動">↓</button>` : ""}
              <button type="button" class="nav-mini-btn" data-rename-dash-folder="${escapeAttr(f.id)}" title="フォルダ名を変更" aria-label="フォルダ名を変更">✎</button>
              <button type="button" class="nav-mini-btn is-danger" data-delete-dash-folder="${escapeAttr(f.id)}" title="フォルダを削除（中のダッシュボードは残ります）" aria-label="フォルダを削除">✕</button>
            </div>
          </div>
          <div class="nav-folder-children" ${f.collapsed ? "hidden" : ""}>
            ${
              children.length
                ? children.map((d) => renderDashRowHtml(d, canDelete)).join("")
                : `<p class="nav-folder-empty">ドラッグしてここへ追加</p>`
            }
          </div>
        </div>`);
    });

    nav.innerHTML = parts.join("");
  }

  function createDashFolder() {
    const raw = window.prompt("新しいフォルダ名を入力", "");
    if (raw === null) return;
    const name = raw.trim();
    if (!name) return;
    if (!Array.isArray(store.folders)) store.folders = [];
    if (store.folders.some((f) => f.name === name)) {
      notify("同じ名前のフォルダがすでにあります");
      return;
    }
    store.folders.push({ id: `df-${Date.now().toString(36)}`, name, collapsed: false });
    saveLayout();
    renderDashboardNav();
    notify(`フォルダ「${name}」を作成しました`);
  }

  function renameDashFolder(folderId) {
    const folder = (store.folders || []).find((f) => f.id === folderId);
    if (!folder) return;
    const raw = window.prompt("フォルダ名を変更", folder.name);
    if (raw === null) return;
    const name = raw.trim();
    if (!name || name === folder.name) return;
    folder.name = name;
    saveLayout();
    renderDashboardNav();
    notify(`フォルダ名を「${name}」に変更しました`);
  }

  function deleteDashFolder(folderId) {
    const folder = (store.folders || []).find((f) => f.id === folderId);
    if (!folder) return;
    if (!window.confirm(`フォルダ「${folder.name}」を削除しますか？（中のダッシュボードは消えずにフォルダ外へ戻ります）`)) return;
    store.folders = (store.folders || []).filter((f) => f.id !== folderId);
    store.dashboards.forEach((d) => {
      if (d.folderId === folderId) d.folderId = "";
    });
    saveLayout();
    renderDashboardNav();
    notify(`フォルダ「${folder.name}」を削除しました`);
  }

  function toggleDashFolder(folderId) {
    const folder = (store.folders || []).find((f) => f.id === folderId);
    if (!folder) return;
    folder.collapsed = !folder.collapsed;
    saveLayout();
    renderDashboardNav();
  }

  function moveDashboardToFolder(dashId, folderId) {
    const target = store.dashboards.find((d) => d.id === dashId);
    if (!target) return;
    const nextFolderId = folderId || "";
    if (target.folderId === nextFolderId) return;
    target.folderId = nextFolderId;
    if (nextFolderId) {
      const folder = (store.folders || []).find((f) => f.id === nextFolderId);
      if (folder) folder.collapsed = false;
    }
    saveLayout();
    renderDashboardNav();
  }

  function reorderDashFolders(fromId, toId) {
    if (!Array.isArray(store.folders)) return;
    const fromIdx = store.folders.findIndex((f) => f.id === fromId);
    const toIdx = store.folders.findIndex((f) => f.id === toId);
    if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return;
    const [moved] = store.folders.splice(fromIdx, 1);
    store.folders.splice(toIdx, 0, moved);
    saveLayout();
    renderDashboardNav();
  }

  function moveDashFolderByOffset(folderId, delta) {
    if (!Array.isArray(store.folders)) return;
    const idx = store.folders.findIndex((f) => f.id === folderId);
    const nextIdx = idx + delta;
    if (idx < 0 || nextIdx < 0 || nextIdx >= store.folders.length) return;
    const [moved] = store.folders.splice(idx, 1);
    store.folders.splice(nextIdx, 0, moved);
    saveLayout();
    renderDashboardNav();
  }

  function switchDashboard(id) {
    const target = store.dashboards.find((d) => d.id === id);
    if (!target) return;
    store.activeId = target.id;
    layout = target.layout;
    undoStack = [];
    updateUndoButton();
    if (isDashboardLocked(target) && isEditMode) {
      isEditMode = false;
      document.body.classList.remove("is-editing-layout");
      const toolbar = document.getElementById("layoutEditToolbar");
      if (toolbar) toolbar.hidden = true;
      const btn = document.getElementById("editLayoutBtn");
      if (btn) {
        btn.classList.remove("is-active");
        const label = btn.querySelector("span");
        if (label) label.textContent = "レイアウト編集";
      }
    }
    saveLayout();
    renderDashboardNav();
    applyLayout();
  }

  function renderDashModalFolderSelect(selectedFolderId = "") {
    const sel = document.getElementById("dashboardFolderSelect");
    const wrap = document.getElementById("dashboardFolderWrap");
    if (!sel) return;
    const folders = Array.isArray(store.folders) ? store.folders : [];
    if (wrap) wrap.hidden = folders.length === 0;
    sel.innerHTML = [
      `<option value="">なし（フォルダ外）</option>`,
      ...folders.map(
        (f) => `<option value="${escapeAttr(f.id)}" ${f.id === selectedFolderId ? "selected" : ""}>📁 ${escapeHtml(f.name)}</option>`
      ),
    ].join("");
  }

  function openDashboardModal(type, targetId = null) {
    dashModalMode = { type, targetId };
    const modal = document.getElementById("dashboardModal");
    const titleEl = document.getElementById("dashboardModalTitle");
    const inputEl = document.getElementById("dashboardNameInput");
    const dupWrap = document.getElementById("duplicateLayoutWrap");
    const dupCheck = document.getElementById("duplicateLayoutCheck");
    const saveBtn = document.getElementById("saveDashModalBtn");

    if (type === "rename") {
      const target = store.dashboards.find((d) => d.id === targetId);
      if (!target) return;
      titleEl.textContent = "ダッシュボード設定を変更";
      inputEl.value = target.name;
      renderDashModalFolderSelect(target.folderId || "");
      dupWrap.hidden = true;
      saveBtn.textContent = "保存する";
    } else {
      const active = getActiveDashboard();
      titleEl.textContent = "新しいダッシュボードを作成";
      inputEl.value = "";
      renderDashModalFolderSelect(active?.folderId || "");
      dupWrap.hidden = false;
      dupCheck.checked = false;
      saveBtn.textContent = "作成する";
    }

    modal.hidden = false;
    setTimeout(() => {
      inputEl.focus();
      inputEl.select();
    }, 0);
  }

  function closeDashboardModal() {
    document.getElementById("dashboardModal").hidden = true;
  }

  function createDashboard(name, copyCurrent, folderId = "") {
    const id = `dash-${Date.now().toString(36)}`;
    const newLayout = copyCurrent
      ? layout.map((item) => ({ ...item }))
      : createDefaultLayout(true);
    store.dashboards.push({ id, name, locked: false, folderId: folderId || "", layout: newLayout });
    if (folderId) {
      const folder = (store.folders || []).find((f) => f.id === folderId);
      if (folder) folder.collapsed = false;
    }
    switchDashboard(id);
    notify(`「${name}」を作成しました${copyCurrent ? "" : "（ウィジェットから項目を追加できます）"}`);
  }

  function renameDashboard(id, name, folderId) {
    const target = store.dashboards.find((d) => d.id === id);
    if (!target) return;
    target.name = name;
    if (typeof folderId === "string") {
      target.folderId = folderId;
      if (folderId) {
        const folder = (store.folders || []).find((f) => f.id === folderId);
        if (folder) folder.collapsed = false;
      }
    }
    saveLayout();
    renderDashboardNav();
    notify(`ダッシュボード「${name}」を更新しました`);
  }

  function reorderDashboards(fromId, toId) {
    const fromIdx = store.dashboards.findIndex((d) => d.id === fromId);
    const toIdx = store.dashboards.findIndex((d) => d.id === toId);
    if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return;
    const toDash = store.dashboards[toIdx];
    const [moved] = store.dashboards.splice(fromIdx, 1);
    moved.folderId = toDash.folderId || "";
    const nextToIdx = store.dashboards.findIndex((d) => d.id === toId);
    store.dashboards.splice(nextToIdx, 0, moved);
    saveLayout();
    renderDashboardNav();
  }

  function deleteDashboard(id) {
    if (store.dashboards.length <= 1) {
      notify("最後のダッシュボードは削除できません");
      return;
    }
    const target = store.dashboards.find((d) => d.id === id);
    if (!target) return;
    if (!window.confirm(`ダッシュボード「${target.name}」を削除しますか？`)) return;
    store.dashboards = store.dashboards.filter((d) => d.id !== id);
    if (store.activeId === id) {
      store.activeId = store.dashboards[0].id;
      layout = store.dashboards[0].layout;
    }
    saveLayout();
    renderDashboardNav();
    applyLayout();
    notify(`「${target.name}」を削除しました`);
  }

  function clamp(val, min, max) {
    return Math.min(max, Math.max(min, val));
  }

  function notify(msg) {
    if (typeof window.showToast === "function") window.showToast(msg);
  }

  function ensureWidgetChrome(el, def) {
    if (el.dataset.chromeReady === "1") return;
    el.dataset.chromeReady = "1";

    const presetOptions = SIZE_PRESETS.map(
      (p) => `<option value="${p.id}">${p.label}</option>`
    ).join("");

    const bar = document.createElement("div");
    bar.className = "widget-edit-bar";
    bar.innerHTML = `
      <span class="widget-drag-handle" data-edit-title title="ドラッグして位置を移動">⠿ ${def.title}</span>
      <div class="widget-edit-actions">
        <span class="widget-size-badge" data-size-badge></span>
        <select class="widget-preset-select" data-size-preset aria-label="サイズプリセット" title="サイズプリセットを選択">
          <option value="">サイズ選択...</option>
          ${presetOptions}
        </select>
        <button type="button" class="widget-mini-btn widget-mobile-move" data-action="move-up" title="上へ移動">↑</button>
        <button type="button" class="widget-mini-btn widget-mobile-move" data-action="move-down" title="下へ移動">↓</button>
        <button type="button" class="widget-mini-btn" data-action="rename" title="ウィジェット名を変更">✎</button>
        <button type="button" class="widget-mini-btn" data-action="toggle-title" data-title-toggle title="ウィジェット名の表示/非表示を切替">👁</button>
        <button type="button" class="widget-mini-btn widget-desktop-only" data-action="shrink" title="幅を狭く（最小2/12）">↔−</button>
        <button type="button" class="widget-mini-btn widget-desktop-only" data-action="grow" title="幅を広く（最大12/12）">↔＋</button>
        <button type="button" class="widget-mini-btn" data-action="shorter" title="高さを1行分低く">↕−</button>
        <button type="button" class="widget-mini-btn" data-action="taller" title="高さを1行分高く">↕＋</button>
        <button type="button" class="widget-mini-btn is-danger" data-action="remove" title="非表示にする（後で復元可能）">✕</button>
      </div>
    `;
    el.prepend(bar);

    const handleSE = document.createElement("div");
    handleSE.className = "widget-resize-handle widget-resize-handle-se";
    handleSE.title = "ドラッグで幅・高さを自由変更（ダブルクリックで初期高さに戻す）";
    el.appendChild(handleSE);

    const handleE = document.createElement("div");
    handleE.className = "widget-resize-handle-edge widget-resize-handle-e";
    handleE.title = "ドラッグで幅を変更";
    el.appendChild(handleE);

    const handleS = document.createElement("div");
    handleS.className = "widget-resize-handle-edge widget-resize-handle-s";
    handleS.title = "ドラッグで高さを変更（ダブルクリックで初期高さに戻す）";
    el.appendChild(handleS);

    bar.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-action]");
      if (!btn) return;
      const action = btn.dataset.action;
      if (action === "remove") hideWidget(def.id);
      if (action === "shrink") stepColSpan(def.id, -1);
      if (action === "grow") stepColSpan(def.id, 1);
      if (action === "shorter") stepRowSpan(def.id, -1);
      if (action === "taller") stepRowSpan(def.id, 1);
      if (action === "move-up") moveWidgetByOffset(def.id, -1);
      if (action === "move-down") moveWidgetByOffset(def.id, 1);
      if (action === "rename") renameWidget(def.id);
      if (action === "toggle-title") toggleWidgetTitle(def.id);
    });

    const presetSelect = bar.querySelector("[data-size-preset]");
    presetSelect?.addEventListener("change", (e) => {
      const presetId = e.target.value;
      if (!presetId) return;
      applySizePreset(def.id, presetId);
    });

    setupResizeHandle(el, handleSE, def, "se");
    setupResizeHandle(el, handleE, def, "e");
    setupResizeHandle(el, handleS, def, "s");
    setupDragAndDrop(el, bar, def.id);
  }

  function stepColSpan(id, delta) {
    const item = layout.find((w) => w.id === id);
    const def = getDef(id);
    if (!item || !def) return;
    const nextCols = clamp(item.colSpan + delta, def.minColSpan, MAX_COL_SPAN);
    if (nextCols === item.colSpan) return;
    pushUndoSnapshot();
    item.colSpan = nextCols;
    if (item.col && item.col + item.colSpan - 1 > MAX_COL_SPAN) {
      item.col = MAX_COL_SPAN - item.colSpan + 1;
    }
    resolveCollisions(item.id);
    sortLayoutByGrid();
    saveLayout();
    applyLayout();
  }

  function stepRowSpan(id, delta) {
    const item = layout.find((w) => w.id === id);
    const def = getDef(id);
    if (!item || !def) return;
    const currentRows = item.rowSpan || def.defaultRowSpan || 5;
    const nextRows = clamp(currentRows + delta, MIN_ROW_SPAN, MAX_ROW_SPAN);
    if (nextRows === currentRows) return;
    pushUndoSnapshot();
    item.rowSpan = nextRows;
    item.height = rowSpanToHeight(nextRows);
    resolveCollisions(item.id);
    sortLayoutByGrid();
    saveLayout();
    applyLayout();
  }

  function applySizePreset(id, presetId) {
    const item = layout.find((w) => w.id === id);
    const def = getDef(id);
    const preset = SIZE_PRESETS.find((p) => p.id === presetId);
    if (!item || !def || !preset) return;
    pushUndoSnapshot();
    if (preset.id === "auto") {
      item.colSpan = def.defaultColSpan;
      item.rowSpan = def.defaultRowSpan || heightToRowSpan(def.defaultHeight) || 5;
      item.height = rowSpanToHeight(item.rowSpan);
    } else {
      item.colSpan = clamp(preset.colSpan, def.minColSpan, MAX_COL_SPAN);
      item.rowSpan = clamp(preset.rowSpan, MIN_ROW_SPAN, MAX_ROW_SPAN);
      item.height = rowSpanToHeight(item.rowSpan);
    }
    if (item.col && item.col + item.colSpan - 1 > MAX_COL_SPAN) {
      item.col = MAX_COL_SPAN - item.colSpan + 1;
    }
    resolveCollisions(item.id);
    sortLayoutByGrid();
    saveLayout();
    applyLayout();
    notify(`「${item.customTitle || def.title}」を ${preset.label} に変更しました`);
  }

  function setupResizeHandle(el, handle, def, axis = "se") {
    if (axis === "se" || axis === "s") {
      handle.addEventListener("dblclick", (e) => {
        e.stopPropagation();
        const item = layout.find((w) => w.id === def.id);
        if (!item) return;
        pushUndoSnapshot();
        item.rowSpan = def.defaultRowSpan || heightToRowSpan(def.defaultHeight) || 5;
        item.height = rowSpanToHeight(item.rowSpan);
        resolveCollisions(item.id);
        sortLayoutByGrid();
        saveLayout();
        applyLayout();
        notify(`「${item.customTitle || def.title}」の高さを初期サイズに戻しました`);
      });
    }

    handle.addEventListener("pointerdown", (e) => {
      if (!isEditMode || !isDesktopGrid() || e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();

      const canvas = document.getElementById("widgetCanvas");
      const item = layout.find((w) => w.id === def.id);
      if (!canvas || !item) return;

      ensureGridPositions(layout);
      const startX = e.clientX;
      const startY = e.clientY;
      const startColSpan = item.colSpan;
      const startRowSpan = item.rowSpan || def.defaultRowSpan || 5;
      const startCol = item.col || 1;
      const startRow = item.row || 1;
      const maxAllowedCols = MAX_COL_SPAN - startCol + 1;
      const metrics = getCanvasGridMetrics(canvas);

      let targetCols = startColSpan;
      let targetRows = startRowSpan;
      let cancelled = false;

      el.classList.add("is-resizing");
      canvas.classList.add("is-dragging-grid");
      handle.setPointerCapture(e.pointerId);
      showGridGhost(canvas, startCol, startRow, targetCols, targetRows);

      const finish = (commit) => {
        activeGridInteraction = null;
        el.classList.remove("is-resizing");
        canvas.classList.remove("is-dragging-grid");
        removeGridGhost(canvas);
        handle.removeEventListener("pointermove", onMove);
        handle.removeEventListener("pointerup", onUp);
        handle.removeEventListener("pointercancel", onCancel);

        if (commit && !cancelled && (targetCols !== startColSpan || targetRows !== startRowSpan)) {
          pushUndoSnapshot();
          item.colSpan = targetCols;
          item.rowSpan = targetRows;
          item.height = rowSpanToHeight(targetRows);
          resolveCollisions(item.id);
          sortLayoutByGrid();
          saveLayout();
          applyLayout();
          window.dispatchEvent(new Event("resize"));
        } else {
          item.colSpan = startColSpan;
          item.rowSpan = startRowSpan;
          applyItemStyle(el, item);
          updateCanvasGridRows(canvas);
        }
      };

      const onMove = (ev) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (axis === "se" || axis === "e") {
          const dCols = Math.round(dx / metrics.colPitch);
          targetCols = clamp(startColSpan + dCols, def.minColSpan, maxAllowedCols);
        }
        if (axis === "se" || axis === "s") {
          const dRows = Math.round(dy / metrics.rowPitch);
          targetRows = clamp(startRowSpan + dRows, MIN_ROW_SPAN, MAX_ROW_SPAN);
        }
        item.colSpan = targetCols;
        item.rowSpan = targetRows;
        applyItemStyle(el, item);
        showGridGhost(canvas, startCol, startRow, targetCols, targetRows);
        updateCanvasGridRows(canvas, startRow + targetRows + 2);
      };

      const onUp = () => finish(true);
      const onCancel = () => {
        cancelled = true;
        finish(false);
      };

      activeGridInteraction = { cancel: onCancel };
      handle.addEventListener("pointermove", onMove);
      handle.addEventListener("pointerup", onUp);
      handle.addEventListener("pointercancel", onCancel);
    });
  }

  function setupDragAndDrop(el, bar, id) {
    bar.addEventListener("pointerdown", (e) => {
      if (!isEditMode || !isDesktopGrid() || e.button !== 0) return;
      if (el.classList.contains("is-resizing")) return;
      if (e.target.closest("button, select, option, input, textarea, a")) return;

      const canvas = document.getElementById("widgetCanvas");
      const item = layout.find((w) => w.id === id);
      if (!canvas || !item) return;

      e.preventDefault();
      ensureGridPositions(layout);

      const startX = e.clientX;
      const startY = e.clientY;
      const startCol = item.col || 1;
      const startRow = item.row || 1;
      const colSpan = item.colSpan;
      const rowSpan = item.rowSpan || 5;
      const metrics = getCanvasGridMetrics(canvas);

      let dragging = false;
      let targetCol = startCol;
      let targetRow = startRow;

      bar.setPointerCapture(e.pointerId);

      const cleanup = () => {
        activeGridInteraction = null;
        el.classList.remove("is-dragging");
        el.style.transform = "";
        canvas.classList.remove("is-dragging-grid");
        removeGridGhost(canvas);
        bar.removeEventListener("pointermove", onMove);
        bar.removeEventListener("pointerup", onUp);
        bar.removeEventListener("pointercancel", onCancel);
        updateCanvasGridRows(canvas);
      };

      const onMove = (ev) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (!dragging) {
          if (Math.hypot(dx, dy) < 4) return;
          dragging = true;
          el.classList.add("is-dragging");
          canvas.classList.add("is-dragging-grid");
        }
        el.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;

        const dCols = Math.round(dx / metrics.colPitch);
        const dRows = Math.round(dy / metrics.rowPitch);
        targetCol = clamp(startCol + dCols, 1, MAX_COL_SPAN - colSpan + 1);
        targetRow = Math.max(1, startRow + dRows);

        showGridGhost(canvas, targetCol, targetRow, colSpan, rowSpan);
        updateCanvasGridRows(canvas, targetRow + rowSpan + 2);
      };

      const onUp = () => {
        const wasDragging = dragging;
        cleanup();
        if (wasDragging && (targetCol !== startCol || targetRow !== startRow)) {
          pushUndoSnapshot();
          item.col = targetCol;
          item.row = targetRow;
          resolveCollisions(item.id);
          sortLayoutByGrid();
          saveLayout();
          applyLayout();
          window.dispatchEvent(new Event("resize"));
        }
      };

      const onCancel = () => {
        cleanup();
      };

      activeGridInteraction = { cancel: onCancel };
      bar.addEventListener("pointermove", onMove);
      bar.addEventListener("pointerup", onUp);
      bar.addEventListener("pointercancel", onCancel);
    });
  }

  function moveWidgetByOffset(id, dir) {
    const visibleIds = layout.filter((w) => w.visible).map((w) => w.id);
    const curVisIdx = visibleIds.indexOf(id);
    const nextVisIdx = curVisIdx + dir;
    if (curVisIdx < 0 || nextVisIdx < 0 || nextVisIdx >= visibleIds.length) return;
    pushUndoSnapshot();
    const fromItem = layout.find((w) => w.id === id);
    const toItem = layout.find((w) => w.id === visibleIds[nextVisIdx]);
    if (fromItem && toItem) {
      const tmpRow = fromItem.row;
      const tmpCol = fromItem.col;
      fromItem.row = toItem.row;
      fromItem.col = clamp(toItem.col || 1, 1, MAX_COL_SPAN - fromItem.colSpan + 1);
      toItem.row = tmpRow;
      toItem.col = clamp(tmpCol || 1, 1, MAX_COL_SPAN - toItem.colSpan + 1);
      resolveCollisions(fromItem.id);
    }
    reorderWidgets(id, visibleIds[nextVisIdx], false);
  }

  function reorderWidgets(fromId, toId, recordUndo = true) {
    const fromIdx = layout.findIndex((w) => w.id === fromId);
    const toIdx = layout.findIndex((w) => w.id === toId);
    if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return;
    if (recordUndo) pushUndoSnapshot();
    const [moved] = layout.splice(fromIdx, 1);
    layout.splice(toIdx, 0, moved);
    saveLayout();
    applyLayout();
  }

  function renameWidget(id) {
    const item = layout.find((w) => w.id === id);
    const def = getDef(id);
    if (!item || !def) return;
    const current = item.customTitle || def.title;
    const next = window.prompt("ウィジェット名を入力（空欄で初期名に戻す）", current);
    if (next === null) return;
    item.customTitle = next.trim();
    saveLayout();
    applyLayout();
    notify(item.customTitle ? `ウィジェット名を「${item.customTitle}」に変更しました` : `「${def.title}」に戻しました`);
  }

  function toggleWidgetTitle(id) {
    const item = layout.find((w) => w.id === id);
    const def = getDef(id);
    if (!item || !def) return;
    item.hideTitle = !item.hideTitle;
    saveLayout();
    applyLayout();
    notify(`「${item.customTitle || def.title}」の見出しを${item.hideTitle ? "非表示" : "表示"}にしました`);
  }

  function applyItemStyle(el, item) {
    const def = getDef(item.id);
    const rowSpan = item.rowSpan || def?.defaultRowSpan || 5;
    const approxHeight = rowSpanToHeight(rowSpan);

    el.style.setProperty("--col-start", String(item.col || 1));
    el.style.setProperty("--col-span", String(item.colSpan));
    el.style.setProperty("--row-start", String(item.row || 1));
    el.style.setProperty("--row-span", String(rowSpan));
    el.style.removeProperty("--widget-height");
    el.style.minHeight = "";
    el.classList.add("has-custom-height");
    el.classList.toggle("is-compact-width", item.colSpan <= 3);
    el.classList.toggle("is-compact-height", approxHeight <= 180);
    el.classList.toggle("is-title-hidden", Boolean(item.hideTitle));

    const displayTitle = item.customTitle || (def ? def.title : "");
    const editTitleEl = el.querySelector("[data-edit-title]");
    if (editTitleEl) editTitleEl.textContent = `⠿ ${displayTitle}`;

    const toggleBtn = el.querySelector("[data-title-toggle]");
    if (toggleBtn) {
      toggleBtn.classList.toggle("is-off", Boolean(item.hideTitle));
      toggleBtn.title = item.hideTitle ? "ウィジェット名を表示する" : "ウィジェット名を非表示にする";
    }

    const kicker = el.querySelector(".card-kicker, .insight-kicker");
    if (kicker) {
      if (!kicker.dataset.defaultTitle) kicker.dataset.defaultTitle = kicker.textContent.trim();
      kicker.textContent = item.customTitle || kicker.dataset.defaultTitle;
    }

    const badge = el.querySelector("[data-size-badge]");
    if (badge) {
      badge.textContent = `${item.colSpan}列×${rowSpan}行`;
    }

    const presetSelect = el.querySelector("[data-size-preset]");
    if (presetSelect) {
      const matched = SIZE_PRESETS.find(
        (p) => p.id !== "auto" && p.colSpan === item.colSpan && p.rowSpan === rowSpan
      );
      presetSelect.value = matched ? matched.id : "";
    }
  }

  function updateLockView() {
    const active = getActiveDashboard();
    const locked = isDashboardLocked(active);
    document.body.classList.toggle("is-dash-locked", locked);

    const screen = document.getElementById("pinLockScreen");
    const titleEl = document.getElementById("pinLockDashTitle");
    const inputEl = document.getElementById("pinUnlockInput");
    const errEl = document.getElementById("pinUnlockError");
    if (!screen) return;

    screen.hidden = !locked;
    if (locked && active) {
      if (titleEl) titleEl.textContent = `「${active.name}」はロックされています`;
      if (errEl) errEl.hidden = true;
      if (inputEl) {
        inputEl.value = "";
        setTimeout(() => inputEl.focus(), 0);
      }
    }
  }

  function openSettingsModal() {
    renderSettingsModal();
    document.getElementById("settingsModal").hidden = false;
  }

  function closeSettingsModal() {
    document.getElementById("settingsModal").hidden = true;
  }

  function renderSettingsModal() {
    const configured = hasPin();
    const badge = document.getElementById("pinStatusBadge");
    if (badge) {
      badge.textContent = configured ? "PIN設定済み" : "未設定";
      badge.classList.toggle("is-live", configured);
    }
    const curWrap = document.getElementById("currentPinWrap");
    const clearBtn = document.getElementById("clearPinBtn");
    const relockBtn = document.getElementById("relockNowBtn");
    if (curWrap) curWrap.hidden = !configured;
    if (clearBtn) clearBtn.hidden = !configured;
    const unlocked = isPinSessionUnlocked();
    if (relockBtn) {
      relockBtn.hidden = !(configured && unlocked);
      if (unlocked) {
        const remMin = Math.max(1, Math.ceil((getPinUnlockUntil() - Date.now()) / 60000));
        relockBtn.textContent = `今すぐ再ロック（残り約${remMin}分）`;
      }
    }

    ["currentPinInput", "newPinInput", "confirmPinInput"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.value = "";
    });

    const lockList = document.getElementById("dashboardLockList");
    if (!lockList) return;
    lockList.innerHTML = store.dashboards
      .map(
        (d) => `
        <li class="widget-lib-item">
          <div class="widget-lib-info">
            <div class="widget-lib-head">
              <strong>${d.locked ? "🔒 " : ""}${escapeHtml(d.name)}</strong>
              <span class="widget-cat-tag">${d.locked ? "鍵あり" : "鍵なし"}</span>
            </div>
            <p>${d.locked ? "選択時にPIN入力が必要です" : "PINなしで開けます"}</p>
          </div>
          <button type="button" class="widget-lib-btn ${d.locked ? "is-on" : ""}" data-toggle-dash-lock="${escapeAttr(d.id)}">
            ${d.locked ? "鍵を外す" : "鍵をつける"}
          </button>
        </li>`
      )
      .join("");
  }

  function applyLayout() {
    const canvas = document.getElementById("widgetCanvas");
    const pool = document.getElementById("widgetPool");
    if (!canvas || !pool) return;

    ensureGridPositions(layout);
    ensureGridGuideOverlay(canvas);

    const allNodes = new Map();
    document.querySelectorAll(".widget-item[data-widget-id]").forEach((el) => {
      allNodes.set(el.dataset.widgetId, el);
    });

    let visibleCount = 0;
    layout.forEach((item) => {
      const el = allNodes.get(item.id);
      const def = getDef(item.id);
      if (!el || !def) return;

      ensureWidgetChrome(el, def);
      el.draggable = false;
      applyItemStyle(el, item);

      if (item.visible) {
        canvas.appendChild(el);
        visibleCount++;
      } else {
        pool.appendChild(el);
      }
    });

    updateCanvasGridRows(canvas);

    const active = getActiveDashboard();
    const locked = isDashboardLocked(active);
    const hasGsc = !locked && layout.some((item) => item.visible && item.id.startsWith("gsc-"));
    document.body.classList.toggle("has-gsc-widgets", hasGsc);

    const toolbar = document.getElementById("layoutEditToolbar");
    if (toolbar) toolbar.hidden = !isEditMode || locked;
    updateUndoButton();

    const emptyNotice = document.getElementById("emptyCanvasNotice");
    if (emptyNotice) emptyNotice.hidden = locked || visibleCount > 0;
    updateLockView();
    renderLibraryModal();
    if (!locked && typeof Ga4RealtimeWidget !== "undefined") {
      requestAnimationFrame(() => Ga4RealtimeWidget.render());
    }
  }

  function hideWidget(id) {
    const item = layout.find((w) => w.id === id);
    const def = getDef(id);
    if (!item || !def) return;
    pushUndoSnapshot();
    item.visible = false;
    saveLayout();
    applyLayout();
    notify(`「${def.title}」を非表示にしました（ウィジェットから復元可能）`);
  }

  function showWidget(id) {
    const item = layout.find((w) => w.id === id);
    const def = getDef(id);
    if (!item || !def) return;
    pushUndoSnapshot();
    item.visible = true;
    const placed = layout.filter((w) => w.visible && w.id !== id && w.col && w.row);
    const rowSpan = item.rowSpan || def.defaultRowSpan || 5;
    item.rowSpan = rowSpan;
    const canKeepOldSpot =
      item.col &&
      item.row &&
      item.col + item.colSpan - 1 <= MAX_COL_SPAN &&
      !placed.some((p) => rectsOverlap(item, p));
    if (!canKeepOldSpot) {
      const spot = findFirstFreeSpot(item.colSpan, rowSpan, placed, 0, 1);
      item.col = spot.col;
      item.row = spot.row;
    }
    sortLayoutByGrid();
    saveLayout();
    applyLayout();
    notify(`「${def.title}」をダッシュボードに追加しました`);
  }

  function resetLayout() {
    pushUndoSnapshot();
    layout = createDefaultLayout();
    saveLayout();
    applyLayout();
    notify("ウィジェット配置を初期状態に戻しました");
  }

  function setEditMode(next) {
    if (activeGridInteraction) activeGridInteraction.cancel();
    isEditMode = Boolean(next);
    document.body.classList.toggle("is-editing-layout", isEditMode);
    const btn = document.getElementById("editLayoutBtn");
    if (btn) {
      btn.classList.toggle("is-active", isEditMode);
      const label = btn.querySelector("span");
      if (label) label.textContent = isEditMode ? "編集を完了" : "レイアウト編集";
    }
    applyLayout();
    if (isEditMode) notify("2D自由配置モード：好きな列・行へドラッグ、端や右下でリサイズできます");
  }

  function openLibraryModal() {
    renderLibraryModal();
    document.getElementById("widgetModal").hidden = false;
  }

  function closeLibraryModal() {
    document.getElementById("widgetModal").hidden = true;
  }

  function renderLibraryModal() {
    const list = document.getElementById("widgetLibraryList");
    if (!list) return;

    list.innerHTML = REGISTRY.map((def) => {
      const item = layout.find((w) => w.id === def.id);
      const isVisible = item ? item.visible : def.defaultVisible;
      return `
        <li class="widget-lib-item">
          <div class="widget-lib-info">
            <div class="widget-lib-head">
              <strong>${def.title}</strong>
              <span class="widget-cat-tag">${def.category}</span>
            </div>
            <p>${def.desc}</p>
          </div>
          <button type="button" class="widget-lib-btn ${isVisible ? "is-on" : ""}" data-toggle-widget="${def.id}">
            ${isVisible ? "非表示にする" : "追加 / 復元"}
          </button>
        </li>`;
    }).join("");
  }

  // --- 追加ウィジェット：クイックメモ ---
  function initMemoWidget() {
    const area = document.getElementById("quickMemoInput");
    const status = document.getElementById("quickMemoStatus");
    if (!area) return;
    try {
      area.value = localStorage.getItem(MEMO_KEY) || "";
    } catch {
      // 無視
    }
    let timer = null;
    area.addEventListener("input", () => {
      if (status) status.textContent = "保存中...";
      clearTimeout(timer);
      timer = setTimeout(() => {
        try {
          localStorage.setItem(MEMO_KEY, area.value);
          if (status) status.textContent = "自動保存済み";
        } catch {
          if (status) status.textContent = "保存失敗";
        }
      }, 300);
    });
  }

  // --- 追加ウィジェット：クイックリンク集 ---
  function loadLinks() {
    try {
      const raw = localStorage.getItem(LINKS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // 無視
    }
    return [...DEFAULT_LINKS];
  }

  function saveLinks(links) {
    try {
      localStorage.setItem(LINKS_KEY, JSON.stringify(links));
    } catch {
      // 無視
    }
  }

  function getFaviconUrl(rawUrl) {
    try {
      const host = new URL(rawUrl).hostname;
      return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=32`;
    } catch {
      return "";
    }
  }

  function initQuickLinksWidget() {
    const listEl = document.getElementById("quickLinksList");
    const form = document.getElementById("quickLinkForm");
    const toggleBtn = document.getElementById("toggleQuickLinkFormBtn");
    const titleInput = document.getElementById("quickLinkTitle");
    const urlInput = document.getElementById("quickLinkUrl");
    if (!listEl || !form) return;

    let links = loadLinks();

    toggleBtn?.addEventListener("click", () => {
      form.hidden = !form.hidden;
      toggleBtn.textContent = form.hidden ? "＋ 追加" : "閉じる";
      if (!form.hidden) titleInput?.focus();
    });

    function renderLinks() {
      if (!links.length) {
        listEl.innerHTML = `<li class="quick-link-empty">リンクがありません。右上の「＋ 追加」から登録できます。</li>`;
        return;
      }
      listEl.innerHTML = links
        .map((l, idx) => {
          const fav = getFaviconUrl(l.url);
          return `
          <li class="quick-link-row">
            <a href="${escapeAttr(l.url)}" target="_blank" rel="noopener noreferrer" title="${escapeAttr(l.title)} (${escapeAttr(l.url)})">
              ${fav ? `<img class="quick-link-fav" src="${escapeAttr(fav)}" alt="" loading="lazy" onerror="this.style.display='none'" />` : ""}
              <span class="quick-link-label">${escapeHtml(l.title)}</span>
            </a>
            <button type="button" class="quick-link-del" data-del-link="${idx}" aria-label="削除" title="削除">✕</button>
          </li>`;
        })
        .join("");
    }

    listEl.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-del-link]");
      if (!btn) return;
      links.splice(Number(btn.dataset.delLink), 1);
      saveLinks(links);
      renderLinks();
    });

    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const title = titleInput.value.trim();
      let url = urlInput.value.trim();
      if (!title || !url) return;
      if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
      links.push({ title, url });
      saveLinks(links);
      titleInput.value = "";
      urlInput.value = "";
      renderLinks();
      titleInput.focus();
    });

    renderLinks();
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function escapeAttr(str) {
    return escapeHtml(str);
  }

  function init() {
    store = loadStore();
    layout = getActiveDashboard().layout;
    renderDashboardNav();
    applyLayout();
    initMemoWidget();
    initQuickLinksWidget();

    const openMobileDrawer = () => {
      document.body.classList.add("is-drawer-open");
      const bd = document.getElementById("drawerBackdrop");
      if (bd) bd.hidden = false;
    };
    const closeMobileDrawer = () => {
      document.body.classList.remove("is-drawer-open");
      const bd = document.getElementById("drawerBackdrop");
      if (bd) bd.hidden = true;
    };

    document.getElementById("openDrawerBtn")?.addEventListener("click", openMobileDrawer);
    document.getElementById("closeDrawerBtn")?.addEventListener("click", closeMobileDrawer);
    document.getElementById("drawerBackdrop")?.addEventListener("click", closeMobileDrawer);
    document.getElementById("mobileSettingsBtn")?.addEventListener("click", () => {
      closeMobileDrawer();
      openSettingsModal();
    });

    schedulePinRelockTimer();

    document.getElementById("addDashFolderBtn")?.addEventListener("click", () => {
      createDashFolder();
    });
    document.getElementById("addDashboardBtn")?.addEventListener("click", () => {
      closeMobileDrawer();
      openDashboardModal("create");
    });
    document.getElementById("renameCurrentDashBtn")?.addEventListener("click", () => {
      const active = getActiveDashboard();
      if (active) openDashboardModal("rename", active.id);
    });
    document.getElementById("closeDashModalBtn")?.addEventListener("click", closeDashboardModal);
    document.getElementById("cancelDashModalBtn")?.addEventListener("click", closeDashboardModal);
    document.getElementById("dashboardModal")?.addEventListener("click", (e) => {
      if (e.target.id === "dashboardModal") closeDashboardModal();
    });
    document.getElementById("dashboardModalForm")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const name = document.getElementById("dashboardNameInput").value.trim();
      const folderId = document.getElementById("dashboardFolderSelect")?.value || "";
      if (!name) return;
      if (dashModalMode.type === "rename" && dashModalMode.targetId) {
        renameDashboard(dashModalMode.targetId, name, folderId);
      } else {
        const copyCurrent = document.getElementById("duplicateLayoutCheck").checked;
        createDashboard(name, copyCurrent, folderId);
      }
      closeDashboardModal();
    });

    const navList = document.getElementById("dashboardNavList");
    navList?.addEventListener("click", (e) => {
      const moveUpBtn = e.target.closest("[data-move-folder-up]");
      if (moveUpBtn) {
        e.stopPropagation();
        moveDashFolderByOffset(moveUpBtn.dataset.moveFolderUp, -1);
        return;
      }
      const moveDownBtn = e.target.closest("[data-move-folder-down]");
      if (moveDownBtn) {
        e.stopPropagation();
        moveDashFolderByOffset(moveDownBtn.dataset.moveFolderDown, 1);
        return;
      }
      const toggleFolderBtn = e.target.closest("[data-toggle-dash-folder]");
      if (toggleFolderBtn) {
        toggleDashFolder(toggleFolderBtn.dataset.toggleDashFolder);
        return;
      }
      const renameFolderBtn = e.target.closest("[data-rename-dash-folder]");
      if (renameFolderBtn) {
        e.stopPropagation();
        renameDashFolder(renameFolderBtn.dataset.renameDashFolder);
        return;
      }
      const delFolderBtn = e.target.closest("[data-delete-dash-folder]");
      if (delFolderBtn) {
        e.stopPropagation();
        deleteDashFolder(delFolderBtn.dataset.deleteDashFolder);
        return;
      }
      const renameBtn = e.target.closest("[data-rename-dash]");
      if (renameBtn) {
        e.stopPropagation();
        openDashboardModal("rename", renameBtn.dataset.renameDash);
        return;
      }
      const delBtn = e.target.closest("[data-delete-dash]");
      if (delBtn) {
        e.stopPropagation();
        deleteDashboard(delBtn.dataset.deleteDash);
        return;
      }
      const selBtn = e.target.closest("[data-select-dash]");
      if (selBtn) {
        switchDashboard(selBtn.dataset.selectDash);
        closeMobileDrawer();
      }
    });
    navList?.addEventListener("dblclick", (e) => {
      const selBtn = e.target.closest("[data-select-dash]");
      if (selBtn) openDashboardModal("rename", selBtn.dataset.selectDash);
    });
    navList?.addEventListener("dragstart", (e) => {
      if (e.target.closest(".nav-mini-btn")) {
        e.preventDefault();
        return;
      }
      const row = e.target.closest(".nav-dash-row[data-dash-id]");
      if (row) {
        draggingDashId = row.dataset.dashId;
        draggingDashFolderId = null;
        row.classList.add("is-dragging");
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", draggingDashId);
        return;
      }
      const folderHead = e.target.closest(".nav-folder-head[data-drag-folder-id]");
      if (folderHead) {
        draggingDashFolderId = folderHead.dataset.dragFolderId;
        draggingDashId = null;
        folderHead.classList.add("is-dragging");
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", draggingDashFolderId);
      }
    });
    navList?.addEventListener("dragover", (e) => {
      if (draggingDashFolderId) {
        const folderGroup = e.target.closest(".nav-folder-group[data-dash-folder-id]");
        if (!folderGroup || folderGroup.dataset.dashFolderId === draggingDashFolderId) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        navList.querySelectorAll(".is-drag-over").forEach((n) => {
          if (n !== folderGroup) n.classList.remove("is-drag-over");
        });
        folderGroup.classList.add("is-drag-over");
        return;
      }
      if (!draggingDashId) return;
      const row = e.target.closest(".nav-dash-row[data-dash-id]");
      if (row && row.dataset.dashId !== draggingDashId) {
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        navList.querySelectorAll(".is-drag-over").forEach((n) => {
          if (n !== row) n.classList.remove("is-drag-over");
        });
        row.classList.add("is-drag-over");
        return;
      }
      const folderDrop = e.target.closest("[data-folder-drop]");
      if (folderDrop) {
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        navList.querySelectorAll(".is-drag-over").forEach((n) => {
          if (n !== folderDrop) n.classList.remove("is-drag-over");
        });
        folderDrop.classList.add("is-drag-over");
      }
    });
    navList?.addEventListener("dragleave", (e) => {
      const target = e.target.closest(".nav-dash-row, .nav-folder-group, [data-folder-drop]");
      if (target && !target.contains(e.relatedTarget)) target.classList.remove("is-drag-over");
    });
    navList?.addEventListener("drop", (e) => {
      if (draggingDashFolderId) {
        const folderGroup = e.target.closest(".nav-folder-group[data-dash-folder-id]");
        if (!folderGroup || folderGroup.dataset.dashFolderId === draggingDashFolderId) return;
        e.preventDefault();
        folderGroup.classList.remove("is-drag-over");
        reorderDashFolders(draggingDashFolderId, folderGroup.dataset.dashFolderId);
        return;
      }
      if (!draggingDashId) return;
      const row = e.target.closest(".nav-dash-row[data-dash-id]");
      if (row && row.dataset.dashId !== draggingDashId) {
        e.preventDefault();
        row.classList.remove("is-drag-over");
        reorderDashboards(draggingDashId, row.dataset.dashId);
        return;
      }
      const folderDrop = e.target.closest("[data-folder-drop]");
      if (folderDrop) {
        e.preventDefault();
        folderDrop.classList.remove("is-drag-over");
        moveDashboardToFolder(draggingDashId, folderDrop.dataset.folderDrop || "");
      }
    });
    navList?.addEventListener("dragend", () => {
      draggingDashId = null;
      draggingDashFolderId = null;
      navList.querySelectorAll(".is-dragging, .is-drag-over").forEach((n) => {
        n.classList.remove("is-dragging", "is-drag-over");
      });
    });

    document.getElementById("openSettingsBtn")?.addEventListener("click", () => {
      closeMobileDrawer();
      openSettingsModal();
    });
    document.getElementById("closeSettingsModalBtn")?.addEventListener("click", closeSettingsModal);
    document.getElementById("apiSettingsBtn")?.addEventListener("click", closeSettingsModal);
    document.getElementById("googleConnectBtn")?.addEventListener("click", closeSettingsModal);
    document.getElementById("settingsModal")?.addEventListener("click", (e) => {
      if (e.target.id === "settingsModal") closeSettingsModal();
    });

    document.getElementById("pinSetupForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const currentPin = document.getElementById("currentPinInput").value.trim();
      const newPin = document.getElementById("newPinInput").value.trim();
      const confirmPin = document.getElementById("confirmPinInput").value.trim();

      if (hasPin()) {
        if (!currentPin || !(await verifyPin(currentPin))) {
          notify("現在のPINが正しくありません");
          return;
        }
      }
      if (newPin.length < 4 || newPin.length > 12) {
        notify("PINは4〜12文字で入力してください");
        return;
      }
      if (newPin !== confirmPin) {
        notify("確認用PINが一致しません");
        return;
      }

      const hashed = await hashPin(newPin);
      localStorage.setItem(PIN_HASH_KEY, hashed);
      renderSettingsModal();
      renderDashboardNav();
      applyLayout();
      notify("PINを保存しました");
    });

    document.getElementById("clearPinBtn")?.addEventListener("click", async () => {
      const currentPin = document.getElementById("currentPinInput").value.trim();
      if (!currentPin || !(await verifyPin(currentPin))) {
        notify("PINを削除するには「現在のPIN」を入力してください");
        document.getElementById("currentPinInput")?.focus();
        return;
      }
      localStorage.removeItem(PIN_HASH_KEY);
      store.dashboards.forEach((d) => {
        d.locked = false;
      });
      clearPinSession();
      saveLayout();
      renderSettingsModal();
      renderDashboardNav();
      applyLayout();
      notify("PINを削除し、全ダッシュボードの鍵を解除しました");
    });

    document.getElementById("relockNowBtn")?.addEventListener("click", () => {
      clearPinSession();
      renderSettingsModal();
      applyLayout();
      closeSettingsModal();
      notify("鍵付きダッシュボードを再ロックしました");
    });

    document.getElementById("dashboardLockList")?.addEventListener("click", async (e) => {
      const btn = e.target.closest("[data-toggle-dash-lock]");
      if (!btn) return;
      const target = store.dashboards.find((d) => d.id === btn.dataset.toggleDashLock);
      if (!target) return;
      if (!target.locked && !hasPin()) {
        notify("先に上のフォームからPINを設定してください");
        document.getElementById("newPinInput")?.focus();
        return;
      }
      if (target.locked && isDashboardLocked(target)) {
        const currentPin = document.getElementById("currentPinInput").value.trim();
        if (!currentPin || !(await verifyPin(currentPin))) {
          notify("鍵を外すには上の「現在のPIN」を入力してください");
          document.getElementById("currentPinInput")?.focus();
          return;
        }
      }
      target.locked = !target.locked;
      saveLayout();
      renderSettingsModal();
      renderDashboardNav();
      applyLayout();
      notify(`「${target.name}」の鍵を${target.locked ? "ON" : "OFF"}にしました`);
    });

    document.getElementById("pinUnlockForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const inputEl = document.getElementById("pinUnlockInput");
      const errEl = document.getElementById("pinUnlockError");
      const active = getActiveDashboard();
      if (!active) return;

      const ok = await verifyPin(inputEl.value.trim());
      if (!ok) {
        if (errEl) errEl.hidden = false;
        inputEl.select();
        return;
      }
      unlockPinSession();
      if (errEl) errEl.hidden = true;
      applyLayout();
      notify(`「${active.name}」のロックを解除しました（15分間維持）`);
    });

    document.getElementById("editLayoutBtn")?.addEventListener("click", () => setEditMode(!isEditMode));
    document.getElementById("layoutDoneBtn")?.addEventListener("click", () => setEditMode(false));
    document.getElementById("layoutCompactBtn")?.addEventListener("click", compactLayout);
    document.getElementById("layoutUndoBtn")?.addEventListener("click", undoLayout);
    document.getElementById("layoutResetBtn")?.addEventListener("click", () => {
      if (window.confirm("このダッシュボードの配置を初期状態に戻しますか？")) resetLayout();
    });
    document.getElementById("openWidgetsBtn")?.addEventListener("click", openLibraryModal);
    document.getElementById("emptyOpenWidgetsBtn")?.addEventListener("click", openLibraryModal);
    document.getElementById("closeWidgetModalBtn")?.addEventListener("click", closeLibraryModal);
    document.getElementById("resetLayoutBtn")?.addEventListener("click", resetLayout);

    document.addEventListener("keydown", (e) => {
      if (!isEditMode) return;
      if (e.key === "Escape" && activeGridInteraction) {
        e.preventDefault();
        activeGridInteraction.cancel();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z") {
        const tag = document.activeElement?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || document.activeElement?.isContentEditable) return;
        e.preventDefault();
        undoLayout();
      }
    });

    window.addEventListener("resize", () => {
      const canvas = document.getElementById("widgetCanvas");
      if (canvas) updateCanvasGridRows(canvas);
    });

    document.getElementById("widgetModal")?.addEventListener("click", (e) => {
      if (e.target.id === "widgetModal") closeLibraryModal();
    });

    document.getElementById("widgetLibraryList")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-toggle-widget]");
      if (!btn) return;
      const id = btn.dataset.toggleWidget;
      const item = layout.find((w) => w.id === id);
      if (!item) return;
      if (item.visible) hideWidget(id);
      else showWidget(id);
    });
  }

  return { init, setEditMode, openLibraryModal, showWidget, hideWidget, resetLayout };
})();

document.addEventListener("DOMContentLoaded", () => WidgetManager.init());
