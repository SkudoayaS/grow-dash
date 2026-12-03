// ウィジェット管理モジュール（追加・削除・復元・並び替え・自由リサイズ・保存）
const WidgetManager = (() => {
  const LAYOUT_KEY = "growdash_layout_v1";
  const MEMO_KEY = "growdash_widget_memo_v1";
  const LINKS_KEY = "growdash_widget_links_v1";

  const REGISTRY = [
    {
      id: "gsc-kpis",
      title: "GSC KPIカード（4指標）",
      desc: "クリック数・表示回数・平均CTR・掲載順位のサマリー",
      category: "Search Console",
      defaultColSpan: 12,
      minColSpan: 4,
      defaultHeight: null,
      defaultVisible: true,
    },
    {
      id: "gsc-chart",
      title: "検索パフォーマンス推移",
      desc: "日別のクリック数・表示回数・CTR・順位の折れ線グラフ",
      category: "Search Console",
      defaultColSpan: 8,
      minColSpan: 4,
      defaultHeight: null,
      defaultVisible: true,
    },
    {
      id: "gsc-devices",
      title: "デバイス別クリック",
      desc: "モバイル・PC・タブレットの割合ドーナツチャート",
      category: "Search Console",
      defaultColSpan: 4,
      minColSpan: 3,
      defaultHeight: null,
      defaultVisible: true,
    },
    {
      id: "gsc-insight",
      title: "サーチインサイト",
      desc: "期間内の最高クリック日と平均比のハイライト",
      category: "Search Console",
      defaultColSpan: 8,
      minColSpan: 4,
      defaultHeight: null,
      defaultVisible: true,
    },
    {
      id: "gsc-queries",
      title: "上位の検索クエリ",
      desc: "クリック数の多い検索キーワード一覧",
      category: "Search Console",
      defaultColSpan: 4,
      minColSpan: 3,
      defaultHeight: null,
      defaultVisible: true,
    },
    {
      id: "memo-pad",
      title: "クイックメモ",
      desc: "改善アイデアや気づきを自動保存できるメモ帳",
      category: "ツール",
      defaultColSpan: 6,
      minColSpan: 3,
      defaultHeight: 240,
      defaultVisible: false,
    },
    {
      id: "quick-links",
      title: "クイックリンク集",
      desc: "よく使う管理画面やサイトを登録できるリンク集",
      category: "ツール",
      defaultColSpan: 6,
      minColSpan: 3,
      defaultHeight: 240,
      defaultVisible: false,
    },
  ];

  const DEFAULT_LINKS = [
    { title: "Google Search Console", url: "https://search.google.com/search-console" },
    { title: "Google Cloud Console", url: "https://console.cloud.google.com/" },
  ];

  let layout = [];
  let isEditMode = false;
  let draggingId = null;

  function getDef(id) {
    return REGISTRY.find((r) => r.id === id);
  }

  function createDefaultLayout() {
    return REGISTRY.map((r) => ({
      id: r.id,
      visible: r.defaultVisible,
      colSpan: r.defaultColSpan,
      height: r.defaultHeight,
    }));
  }

  function loadLayout() {
    try {
      const raw = localStorage.getItem(LAYOUT_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length) {
          const seen = new Set();
          const merged = [];
          parsed.forEach((item) => {
            const def = getDef(item.id);
            if (!def || seen.has(item.id)) return;
            seen.add(item.id);
            merged.push({
              id: item.id,
              visible: Boolean(item.visible),
              colSpan: clamp(Number(item.colSpan) || def.defaultColSpan, def.minColSpan, 12),
              height: item.height ? Math.max(120, Number(item.height)) : null,
            });
          });
          // 新規追加されたウィジェットを末尾に補完
          REGISTRY.forEach((def) => {
            if (!seen.has(def.id)) {
              merged.push({
                id: def.id,
                visible: def.defaultVisible,
                colSpan: def.defaultColSpan,
                height: def.defaultHeight,
              });
            }
          });
          return merged;
        }
      }
    } catch {
      // デフォルト使用
    }
    return createDefaultLayout();
  }

  function saveLayout() {
    try {
      localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout));
    } catch {
      // 無視
    }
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

    const bar = document.createElement("div");
    bar.className = "widget-edit-bar";
    bar.innerHTML = `
      <span class="widget-drag-handle" title="ドラッグして位置を移動">⠿ ${def.title}</span>
      <div class="widget-edit-actions">
        <span class="widget-size-badge" data-size-badge></span>
        <button type="button" class="widget-mini-btn" data-action="shrink" title="幅を狭く">−</button>
        <button type="button" class="widget-mini-btn" data-action="grow" title="幅を広く">＋</button>
        <button type="button" class="widget-mini-btn is-danger" data-action="remove" title="非表示にする（後で復元可能）">✕</button>
      </div>
    `;
    el.prepend(bar);

    const handle = document.createElement("div");
    handle.className = "widget-resize-handle";
    handle.title = "ドラッグでサイズ変更（ダブルクリックで高さ自動）";
    el.appendChild(handle);

    bar.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-action]");
      if (!btn) return;
      const action = btn.dataset.action;
      if (action === "remove") hideWidget(def.id);
      if (action === "shrink") stepColSpan(def.id, -1);
      if (action === "grow") stepColSpan(def.id, 1);
    });

    setupResizeHandle(el, handle, def);
    setupDragAndDrop(el, def.id);
  }

  function stepColSpan(id, delta) {
    const item = layout.find((w) => w.id === id);
    const def = getDef(id);
    if (!item || !def) return;
    item.colSpan = clamp(item.colSpan + delta, def.minColSpan, 12);
    saveLayout();
    applyLayout();
  }

  function setupResizeHandle(el, handle, def) {
    handle.addEventListener("dblclick", (e) => {
      e.stopPropagation();
      const item = layout.find((w) => w.id === def.id);
      if (!item) return;
      item.height = null;
      saveLayout();
      applyLayout();
      notify(`「${def.title}」の高さを自動にリセットしました`);
    });

    handle.addEventListener("pointerdown", (e) => {
      if (!isEditMode) return;
      e.preventDefault();
      e.stopPropagation();

      const canvas = document.getElementById("widgetCanvas");
      const item = layout.find((w) => w.id === def.id);
      if (!canvas || !item) return;

      const startX = e.clientX;
      const startY = e.clientY;
      const startRect = el.getBoundingClientRect();
      const colWidth = canvas.getBoundingClientRect().width / 12;

      el.classList.add("is-resizing");
      handle.setPointerCapture(e.pointerId);

      const onMove = (ev) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        const nextCols = clamp(Math.round((startRect.width + dx) / colWidth), def.minColSpan, 12);
        const nextHeight = Math.max(120, Math.round((startRect.height + dy) / 16) * 16);

        item.colSpan = nextCols;
        item.height = nextHeight;
        applyItemStyle(el, item);
      };

      const onUp = () => {
        el.classList.remove("is-resizing");
        handle.removeEventListener("pointermove", onMove);
        handle.removeEventListener("pointerup", onUp);
        handle.removeEventListener("pointercancel", onUp);
        saveLayout();
      };

      handle.addEventListener("pointermove", onMove);
      handle.addEventListener("pointerup", onUp);
      handle.addEventListener("pointercancel", onUp);
    });
  }

  function setupDragAndDrop(el, id) {
    el.addEventListener("dragstart", (e) => {
      if (!isEditMode || el.classList.contains("is-resizing")) {
        e.preventDefault();
        return;
      }
      draggingId = id;
      el.classList.add("is-dragging");
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", id);
    });

    el.addEventListener("dragend", () => {
      draggingId = null;
      el.classList.remove("is-dragging");
      document.querySelectorAll(".widget-item.is-drag-over").forEach((n) => n.classList.remove("is-drag-over"));
    });

    el.addEventListener("dragover", (e) => {
      if (!isEditMode || !draggingId || draggingId === id) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      el.classList.add("is-drag-over");
    });

    el.addEventListener("dragleave", () => {
      el.classList.remove("is-drag-over");
    });

    el.addEventListener("drop", (e) => {
      if (!isEditMode || !draggingId || draggingId === id) return;
      e.preventDefault();
      el.classList.remove("is-drag-over");
      reorderWidgets(draggingId, id);
    });
  }

  function reorderWidgets(fromId, toId) {
    const fromIdx = layout.findIndex((w) => w.id === fromId);
    const toIdx = layout.findIndex((w) => w.id === toId);
    if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return;
    const [moved] = layout.splice(fromIdx, 1);
    layout.splice(toIdx, 0, moved);
    saveLayout();
    applyLayout();
  }

  function applyItemStyle(el, item) {
    el.style.setProperty("--col-span", String(item.colSpan));
    el.style.minHeight = item.height ? `${item.height}px` : "";
    el.classList.toggle("has-custom-height", Boolean(item.height));
    const badge = el.querySelector("[data-size-badge]");
    if (badge) {
      badge.textContent = item.height ? `${item.colSpan}/12 · ${item.height}px` : `${item.colSpan}/12`;
    }
  }

  function applyLayout() {
    const canvas = document.getElementById("widgetCanvas");
    const pool = document.getElementById("widgetPool");
    if (!canvas || !pool) return;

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
      el.draggable = isEditMode;
      applyItemStyle(el, item);

      if (item.visible) {
        canvas.appendChild(el);
        visibleCount++;
      } else {
        pool.appendChild(el);
      }
    });

    const emptyNotice = document.getElementById("emptyCanvasNotice");
    if (emptyNotice) emptyNotice.hidden = visibleCount > 0;
    renderLibraryModal();
  }

  function hideWidget(id) {
    const item = layout.find((w) => w.id === id);
    const def = getDef(id);
    if (!item || !def) return;
    item.visible = false;
    saveLayout();
    applyLayout();
    notify(`「${def.title}」を非表示にしました（ウィジェットから復元可能）`);
  }

  function showWidget(id) {
    const item = layout.find((w) => w.id === id);
    const def = getDef(id);
    if (!item || !def) return;
    item.visible = true;
    saveLayout();
    applyLayout();
    notify(`「${def.title}」をダッシュボードに追加しました`);
  }

  function resetLayout() {
    layout = createDefaultLayout();
    saveLayout();
    applyLayout();
    notify("ウィジェット配置を初期状態に戻しました");
  }

  function setEditMode(next) {
    isEditMode = Boolean(next);
    document.body.classList.toggle("is-editing-layout", isEditMode);
    const btn = document.getElementById("editLayoutBtn");
    if (btn) {
      btn.classList.toggle("is-active", isEditMode);
      const label = btn.querySelector("span");
      if (label) label.textContent = isEditMode ? "編集を完了" : "レイアウト編集";
    }
    applyLayout();
    if (isEditMode) notify("編集モード：ドラッグで移動、右下ハンドルでサイズ変更できます");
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

  function initQuickLinksWidget() {
    const listEl = document.getElementById("quickLinksList");
    const form = document.getElementById("quickLinkForm");
    const titleInput = document.getElementById("quickLinkTitle");
    const urlInput = document.getElementById("quickLinkUrl");
    if (!listEl || !form) return;

    let links = loadLinks();

    function renderLinks() {
      if (!links.length) {
        listEl.innerHTML = `<li class="quick-link-empty">リンクがまだありません。下から追加できます。</li>`;
        return;
      }
      listEl.innerHTML = links
        .map(
          (l, idx) => `
          <li class="quick-link-row">
            <a href="${escapeAttr(l.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(l.title)}</a>
            <button type="button" class="widget-mini-btn is-danger" data-del-link="${idx}" aria-label="削除">✕</button>
          </li>`
        )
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
    layout = loadLayout();
    applyLayout();
    initMemoWidget();
    initQuickLinksWidget();

    document.getElementById("editLayoutBtn")?.addEventListener("click", () => setEditMode(!isEditMode));
    document.getElementById("openWidgetsBtn")?.addEventListener("click", openLibraryModal);
    document.getElementById("emptyOpenWidgetsBtn")?.addEventListener("click", openLibraryModal);
    document.getElementById("closeWidgetModalBtn")?.addEventListener("click", closeLibraryModal);
    document.getElementById("resetLayoutBtn")?.addEventListener("click", resetLayout);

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
