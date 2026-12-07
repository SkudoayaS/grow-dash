// URLブックマーク（タイル式）ウィジェット（OGPサムネイル自動取得・フォルダ・カテゴリー・お気に入り・星評価・一括追加）
const UrlWidget = (() => {
  const STORAGE_KEY = "growdash_widget_urls_v1";
  const CATEGORIES_KEY = "growdash_widget_url_cats_v1";
  const FOLDERS_KEY = "growdash_widget_url_folders_v1";
  const DEFAULT_CATEGORIES = ["ツール", "記事", "参考", "仕事"];
  const SYSTEM_FOLDERS = [
    { id: "main", name: "メイン", icon: "📁", system: true },
    { id: "archived", name: "アーカイブ", icon: "📦", system: true },
  ];

  let items = [];
  let categories = [];
  let customFolders = [];
  let activeFolder = "main";
  let activeCategory = "all";
  let onlyFavorites = false;
  let sortBy = "newest";
  let searchQuery = "";
  let catSearchQuery = "";
  let catModalItemId = null;
  let editingId = null;
  let draggingFolderId = null;
  let isExtFetching = false;

  function normalizeCats(item) {
    if (Array.isArray(item.categories)) {
      return [...new Set(item.categories.map((c) => String(c || "").trim()).filter(Boolean))];
    }
    const single = String(item.category ?? item.tag ?? "").trim();
    return single ? [single] : [];
  }

  function loadItems() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return parsed.map((v) => ({
            ...v,
            folder: v.folder || "main",
            categories: normalizeCats(v),
            favorite: Boolean(v.favorite),
            rating: Math.min(5, Math.max(0, Number(v.rating) || 0)),
            clicks: Math.max(0, Number(v.clicks) || 0),
          }));
        }
      }
    } catch {
      // 無視
    }
    return [];
  }

  function saveItems() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    } catch {
      // 無視
    }
  }

  function loadCategories() {
    let list = [...DEFAULT_CATEGORIES];
    try {
      const raw = localStorage.getItem(CATEGORIES_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) list = parsed.filter((c) => typeof c === "string" && c.trim());
      }
    } catch {
      // 無視
    }
    items.forEach((v) => {
      (v.categories || []).forEach((c) => {
        if (c && !list.includes(c)) list.push(c);
      });
    });
    return list;
  }

  function saveCategories() {
    try {
      localStorage.setItem(CATEGORIES_KEY, JSON.stringify(categories));
    } catch {
      // 無視
    }
  }

  function loadCustomFolders() {
    try {
      const raw = localStorage.getItem(FOLDERS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return parsed.filter((f) => f && f.id && f.name && f.id !== "main" && f.id !== "archived");
        }
      }
    } catch {
      // 無視
    }
    return [];
  }

  function saveCustomFolders() {
    try {
      localStorage.setItem(FOLDERS_KEY, JSON.stringify(customFolders));
    } catch {
      // 無視
    }
  }

  function getAllFolders() {
    return [SYSTEM_FOLDERS[0], ...customFolders, SYSTEM_FOLDERS[1]];
  }

  function getFolderName(folderId) {
    const f = getAllFolders().find((item) => item.id === folderId);
    return f ? f.name : "メイン";
  }

  function notify(msg) {
    if (typeof window.showToast === "function") window.showToast(msg);
  }

  function escapeHtml(str) {
    return String(str ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function getFaviconUrl(domain) {
    if (!domain) return "";
    return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=64`;
  }

  function parseSiteUrl(rawUrl) {
    let urlStr = String(rawUrl || "").trim();
    if (!urlStr) return null;
    if (!/^https?:\/\//i.test(urlStr)) urlStr = `https://${urlStr}`;

    let parsed;
    try {
      parsed = new URL(urlStr);
    } catch {
      return null;
    }
    if (!/^https?:$/i.test(parsed.protocol)) return null;

    const domain = parsed.hostname.replace(/^www\./i, "").toLowerCase();
    const pathSeg = parsed.pathname.split("/").filter(Boolean).pop() || "";
    const fallbackTitle = pathSeg ? `${domain} / ${decodeURIComponentSafe(pathSeg).slice(0, 40)}` : domain;

    return {
      url: urlStr,
      domain,
      favicon: getFaviconUrl(domain),
      thumb: "",
      fallbackTitle,
    };
  }

  function decodeURIComponentSafe(str) {
    try {
      return decodeURIComponent(str);
    } catch {
      return str;
    }
  }

  async function fetchWithTimeout(url, options = {}, timeoutMs = 12000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, { ...options, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  // GAS OGP抽出 → Microlink OGP抽出 の順にタイトル・サムネイルを自動取得
  async function fetchUrlMetadata(info) {
    let title = "";
    let thumb = info.thumb || "";

    // 1. GAS OGPプロキシ（設定済みなら最優先）
    if (typeof GscApi !== "undefined" && GscApi.isConfigured()) {
      try {
        const cfg = GscApi.loadConfig();
        const gasUrl = new URL(cfg.gasUrl.trim());
        gasUrl.searchParams.set("action", "ogp");
        gasUrl.searchParams.set("url", info.url);
        if (cfg.apiToken.trim()) gasUrl.searchParams.set("token", cfg.apiToken.trim());
        const res = await fetchWithTimeout(gasUrl.toString(), { method: "GET", redirect: "follow" }, 12000);
        if (res.ok) {
          const data = await res.json();
          if (data.mode === "ogp") {
            if (data.title) title = data.title;
            if (data.thumb) thumb = data.thumb;
          } else if (!gasOgpWarned) {
            gasOgpWarned = true;
          }
        }
      } catch {
        // フォールバックへ
      }
    }

    // 2. Microlink OGP抽出（未取得時のフォールバック）
    if ((!title || !thumb) && !microlinkRateLimited) {
      try {
        const res = await fetchWithTimeout(
          `https://api.microlink.io/?url=${encodeURIComponent(info.url)}`,
          {},
          10000
        );
        if (res.status === 429) {
          microlinkRateLimited = true;
        } else if (res.ok) {
          const json = await res.json();
          const d = json?.data;
          if (!title && d?.title) title = d.title;
          if (!thumb && (d?.image?.url || d?.logo?.url)) thumb = d.image?.url || d.logo?.url || "";
        }
      } catch {
        // 無視
      }
    }

    return {
      title: title || info.fallbackTitle,
      thumb,
      domain: info.domain,
      favicon: info.favicon,
    };
  }

  function renderCategorySelect(selected = "") {
    const sel = document.getElementById("urlCategorySelect");
    if (!sel) return;
    sel.innerHTML = [
      `<option value="">カテゴリーなし</option>`,
      ...categories.map((c) => `<option value="${escapeHtml(c)}" ${c === selected ? "selected" : ""}>${escapeHtml(c)}</option>`),
    ].join("");
  }

  function renderBulkSelects() {
    const folderSel = document.getElementById("urlBulkFolderSelect");
    if (folderSel) {
      const targetDefault = activeFolder === "all" || activeFolder === "archived" ? "main" : activeFolder;
      folderSel.innerHTML = getAllFolders()
        .map((f) => `<option value="${escapeHtml(f.id)}" ${f.id === targetDefault ? "selected" : ""}>${f.icon || "📁"} ${escapeHtml(f.name)}</option>`)
        .join("");
    }
    const catSel = document.getElementById("urlBulkCategorySelect");
    if (catSel) {
      catSel.innerHTML = [
        `<option value="">カテゴリーなし</option>`,
        ...categories.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`),
      ].join("");
    }
  }

  function renderFolders() {
    const bar = document.getElementById("urlFolderBar");
    if (!bar) return;

    const counts = new Map();
    items.forEach((v) => {
      const fid = v.folder || "main";
      counts.set(fid, (counts.get(fid) || 0) + 1);
    });

    const allFolders = getAllFolders();
    const tabs = allFolders.map((f) => {
      const count = counts.get(f.id) || 0;
      const isActive = activeFolder === f.id;
      const cls = f.id === "archived" ? "is-deleted-tab" : "";
      if (f.system) {
        return `<button type="button" class="video-folder-tab ${cls} ${isActive ? "is-active" : ""}" data-url-folder="${escapeHtml(f.id)}">${f.icon || "📁"} ${escapeHtml(f.name)} (${count})</button>`;
      }
      return `
        <span class="video-cat-chip-wrap video-folder-chip-wrap ${isActive ? "is-active" : ""}" draggable="true" data-url-folder-drag-id="${escapeHtml(f.id)}" title="ドラッグしてフォルダを並べ替え">
          <button type="button" class="video-folder-tab ${isActive ? "is-active" : ""}" data-url-folder="${escapeHtml(f.id)}">📁 ${escapeHtml(f.name)} (${count})</button>
          <button type="button" class="video-cat-del-btn" data-del-url-folder="${escapeHtml(f.id)}" title="フォルダを削除（中のURLはメインへ移動）" aria-label="フォルダを削除">×</button>
        </span>`;
    });

    tabs.push(
      `<button type="button" class="video-folder-tab ${activeFolder === "all" ? "is-active" : ""}" data-url-folder="all">すべて (${items.length})</button>`
    );

    bar.innerHTML = tabs.join("");
  }

  function updateCatFilterButton() {
    const btn = document.getElementById("urlCatModalBtn");
    if (!btn) return;
    const label =
      activeCategory === "all"
        ? "すべて"
        : activeCategory === "__none__"
          ? "未分類"
          : activeCategory;
    btn.textContent = `🏷 カテゴリー: ${label}`;
    btn.classList.toggle("is-active", activeCategory !== "all");
  }

  function renderCategories() {
    updateCatFilterButton();
    const bar = document.getElementById("urlTagBar");
    const titleEl = document.getElementById("urlCatModalTitle");
    if (!bar) return;

    const q = catSearchQuery.toLowerCase();
    const visibleCats = q ? categories.filter((c) => c.toLowerCase().includes(q)) : categories;

    if (catModalItemId) {
      const target = items.find((v) => v.id === catModalItemId);
      if (!target) {
        catModalItemId = null;
      } else {
        if (titleEl) titleEl.textContent = `カテゴリー設定：${target.title.slice(0, 26)}`;
        const selectedSet = new Set(target.categories || []);
        bar.innerHTML = visibleCats.length
          ? visibleCats
              .map((c) => {
                const checked = selectedSet.has(c);
                return `
                  <button type="button" class="video-tag-chip ${checked ? "is-active" : ""}" data-toggle-url-cat="${escapeHtml(c)}">
                    ${checked ? "✓ " : "＋ "}${escapeHtml(c)}
                  </button>`;
              })
              .join("")
          : `<p class="field-help">一致するカテゴリーがありません。上の入力欄から追加できます。</p>`;
        return;
      }
    }

    if (titleEl) titleEl.textContent = "カテゴリー絞り込み・管理（URL）";
    const folderItems = activeFolder === "all" ? items : items.filter((v) => (v.folder || "main") === activeFolder);
    const counts = new Map();
    let uncatCount = 0;
    folderItems.forEach((v) => {
      const cats = v.categories || [];
      if (!cats.length) uncatCount++;
      cats.forEach((c) => counts.set(c, (counts.get(c) || 0) + 1));
    });

    const chips = [
      `<button type="button" class="video-tag-chip ${activeCategory === "all" ? "is-active" : ""}" data-url-cat="all">すべて (${folderItems.length})</button>`,
      ...visibleCats.map(
        (c) => `
          <span class="video-cat-chip-wrap ${activeCategory === c ? "is-active" : ""}">
            <button type="button" class="video-tag-chip ${activeCategory === c ? "is-active" : ""}" data-url-cat="${escapeHtml(c)}" title="${activeCategory === c ? "もう一度クリックで選択解除" : "このカテゴリーで絞り込む"}">
              ${activeCategory === c ? "✓ " : ""}${escapeHtml(c)} (${counts.get(c) || 0})
            </button>
            <button type="button" class="video-cat-edit-btn" data-rename-url-cat="${escapeHtml(c)}" title="カテゴリー名を変更" aria-label="カテゴリー名を変更">✎</button>
            <button type="button" class="video-cat-del-btn" data-del-url-cat="${escapeHtml(c)}" title="カテゴリーを削除" aria-label="カテゴリーを削除">×</button>
          </span>`
      ),
    ];
    if (uncatCount > 0 && !q) {
      chips.push(
        `<button type="button" class="video-tag-chip ${activeCategory === "__none__" ? "is-active" : ""}" data-url-cat="__none__">未分類 (${uncatCount})</button>`
      );
    }
    bar.innerHTML = chips.join("");
  }

  function renderStars(itemId, rating) {
    return [1, 2, 3, 4, 5]
      .map(
        (n) =>
          `<button type="button" class="video-star-btn ${n <= rating ? "is-on" : ""}" data-rate-url="${escapeHtml(itemId)}" data-star="${n}" title="${n}つ星（同じ星で解除）" aria-label="${n}つ星">★</button>`
      )
      .join("");
  }

  function sortItems(list) {
    const arr = [...list];
    if (sortBy === "newest") {
      arr.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    } else if (sortBy === "clicks-desc") {
      arr.sort((a, b) => (b.clicks || 0) - (a.clicks || 0) || (b.createdAt || 0) - (a.createdAt || 0));
    } else if (sortBy === "rating-desc") {
      arr.sort((a, b) => (b.rating || 0) - (a.rating || 0) || (b.createdAt || 0) - (a.createdAt || 0));
    } else if (sortBy === "fav-first") {
      arr.sort((a, b) => Number(Boolean(b.favorite)) - Number(Boolean(a.favorite)) || (b.rating || 0) - (a.rating || 0));
    } else if (sortBy === "title-asc") {
      arr.sort((a, b) => a.title.localeCompare(b.title, "ja"));
    }
    return arr;
  }

  function renderGrid() {
    const grid = document.getElementById("urlTileGrid");
    const countEl = document.getElementById("urlCountLabel");
    const favBtn = document.getElementById("urlFavFilterBtn");
    if (favBtn) {
      favBtn.classList.toggle("is-active", onlyFavorites);
      favBtn.textContent = onlyFavorites ? "♥ お気に入りのみ" : "♡ お気に入り";
    }
    if (!grid) return;

    const q = searchQuery.toLowerCase();
    const filtered = items.filter((v) => {
      const cats = v.categories || [];
      if (activeFolder !== "all" && (v.folder || "main") !== activeFolder) return false;
      if (onlyFavorites && !v.favorite) return false;
      if (activeCategory === "__none__" && cats.length > 0) return false;
      if (activeCategory !== "all" && activeCategory !== "__none__" && !cats.includes(activeCategory)) return false;
      if (!q) return true;
      return (
        v.title.toLowerCase().includes(q) ||
        cats.some((c) => c.toLowerCase().includes(q)) ||
        (v.domain || "").toLowerCase().includes(q) ||
        v.url.toLowerCase().includes(q)
      );
    });

    const sorted = sortItems(filtered);
    if (countEl) countEl.textContent = `${sorted.length}件`;

    if (!sorted.length) {
      const emptyMsg =
        activeFolder === "archived"
          ? "アーカイブフォルダは空です。あとで見るURLや保管したいURLは「📦」ボタンでここへ移動できます。"
          : items.length
            ? "このフォルダ／条件に一致するURLがありません。"
            : "まだURLが登録されていません。「＋ URLを追加」または「＋ 一括追加」から登録してください。";
      grid.innerHTML = `<div class="video-empty-state">${emptyMsg}</div>`;
      return;
    }

    const allFolders = getAllFolders();
    grid.innerHTML = sorted
      .map((v) => {
        const hasThumb = Boolean(v.thumb);
        const favicon = v.favicon || getFaviconUrl(v.domain);
        const isArchived = (v.folder || "main") === "archived";
        const folderOptions = allFolders
          .map(
            (f) =>
              `<option value="${escapeHtml(f.id)}" ${(v.folder || "main") === f.id ? "selected" : ""}>${f.icon || "📁"} ${escapeHtml(f.name)}</option>`
          )
          .join("");
        return `
          <article class="video-tile url-tile ${isArchived ? "is-in-deleted" : ""}" data-url-id="${escapeHtml(v.id)}">
            <div class="video-tile-thumb-wrap">
              <a class="video-tile-thumb url-tile-thumb ${hasThumb ? "" : "is-fallback"}" href="${escapeHtml(v.url)}" target="_blank" rel="noopener noreferrer" data-open-url="${escapeHtml(v.id)}" title="${escapeHtml(v.url)}">
                ${
                  hasThumb
                    ? `<img src="${escapeHtml(v.thumb)}" alt="${escapeHtml(v.title)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove();this.parentElement.classList.add('is-fallback')" />`
                    : ""
                }
                <span class="url-tile-fallback" aria-hidden="true">
                  ${favicon ? `<img class="url-tile-fallback-icon" src="${escapeHtml(favicon)}" alt="" loading="lazy" onerror="this.style.display='none'" />` : ""}
                  <span class="url-tile-fallback-domain">${escapeHtml(v.domain || "LINK")}</span>
                </span>
                <span class="video-tile-play url-tile-open-badge" aria-hidden="true">↗</span>
                <span class="video-tile-provider url-tile-domain">
                  ${favicon ? `<img class="url-domain-favicon" src="${escapeHtml(favicon)}" alt="" loading="lazy" onerror="this.style.display='none'" />` : ""}
                  <span>${escapeHtml(v.domain || "WEB")}</span>
                </span>
              </a>
              <button type="button" class="video-fav-btn ${v.favorite ? "is-fav" : ""}" data-fav-url="${escapeHtml(v.id)}" title="${v.favorite ? "お気に入り解除" : "お気に入りに追加"}" aria-label="お気に入り">
                ${v.favorite ? "♥" : "♡"}
              </button>
            </div>
            <div class="video-tile-body">
              <div class="video-tile-top">
                <a class="video-tile-title" href="${escapeHtml(v.url)}" target="_blank" rel="noopener noreferrer" data-open-url="${escapeHtml(v.id)}" title="${escapeHtml(v.title)}">
                  ${escapeHtml(v.title)}
                </a>
                <div class="video-tile-actions">
                  ${
                    isArchived
                      ? `<button type="button" class="widget-mini-btn" data-move-archived="${escapeHtml(v.id)}" title="メインフォルダに戻す" aria-label="メインフォルダに戻す">↩</button>`
                      : `<button type="button" class="widget-mini-btn" data-move-archived="${escapeHtml(v.id)}" title="アーカイブへ移動" aria-label="アーカイブへ移動">📦</button>`
                  }
                  <button type="button" class="widget-mini-btn" data-edit-url="${escapeHtml(v.id)}" title="編集" aria-label="編集">✎</button>
                  <button type="button" class="widget-mini-btn is-danger" data-del-url="${escapeHtml(v.id)}" title="完全に削除" aria-label="完全に削除">✕</button>
                </div>
              </div>
              <div class="video-star-meta-row">
                <div class="video-star-row" aria-label="星評価">${renderStars(v.id, v.rating || 0)}</div>
                <div class="video-counts-group">
                  ${v.clicks ? `<span class="video-my-plays" title="開いた回数">↗ ${v.clicks}回</span>` : ""}
                </div>
              </div>
              <div class="video-tile-meta">
                <div class="video-tile-cats">
                  ${
                    (v.categories || []).length
                      ? v.categories
                          .map((c) => `<span class="widget-cat-tag">${escapeHtml(c)}</span>`)
                          .join("")
                      : `<span class="video-uncat-tag">未分類</span>`
                  }
                  <button type="button" class="video-cat-quick-btn" data-edit-url-cats="${escapeHtml(v.id)}" title="カテゴリーを複数設定" aria-label="カテゴリーを複数設定">＋</button>
                </div>
                <select class="video-folder-move-select" data-url-folder-select="${escapeHtml(v.id)}" aria-label="フォルダ移動">${folderOptions}</select>
              </div>
            </div>
          </article>`;
      })
      .join("");
  }

  function renderAll() {
    renderFolders();
    renderCategories();
    renderGrid();
  }

  function setAddFormOpen(open) {
    const form = document.getElementById("urlAddForm");
    const btn = document.getElementById("urlToggleAddBtn");
    if (form) form.hidden = !open;
    if (btn) {
      btn.classList.toggle("is-active", open);
      btn.textContent = open ? "✕ 追加を閉じる" : "＋ URLを追加";
    }
  }

  function resetForm(closeAfter = true) {
    editingId = null;
    const form = document.getElementById("urlAddForm");
    if (form) form.reset();
    renderCategorySelect("");
    const submitBtn = document.getElementById("urlSubmitBtn");
    const cancelBtn = document.getElementById("urlCancelEditBtn");
    if (submitBtn) submitBtn.textContent = "追加";
    if (cancelBtn) cancelBtn.hidden = true;
    if (closeAfter) setAddFormOpen(false);
  }

  function startEdit(id) {
    const target = items.find((v) => v.id === id);
    if (!target) return;
    editingId = id;
    setAddFormOpen(true);
    const urlInput = document.getElementById("urlUrlInput");
    const titleInput = document.getElementById("urlTitleInput");
    const ratingSelect = document.getElementById("urlRatingSelect");
    const thumbInput = document.getElementById("urlThumbInput");
    const submitBtn = document.getElementById("urlSubmitBtn");
    const cancelBtn = document.getElementById("urlCancelEditBtn");

    if (urlInput) urlInput.value = target.url;
    if (titleInput) titleInput.value = target.title;
    renderCategorySelect((target.categories && target.categories[0]) || "");
    if (ratingSelect) ratingSelect.value = String(target.rating || 0);
    if (thumbInput) thumbInput.value = target.thumb || "";
    if (submitBtn) submitBtn.textContent = "更新";
    if (cancelBtn) cancelBtn.hidden = false;
    urlInput?.focus();
  }

  function openCatModal(itemId = null) {
    catModalItemId = itemId;
    catSearchQuery = "";
    const searchEl = document.getElementById("urlCatSearchInput");
    if (searchEl) searchEl.value = "";
    renderCategories();
    const modal = document.getElementById("urlCatModal");
    if (modal) modal.hidden = false;
  }

  function closeCatModal() {
    catModalItemId = null;
    const modal = document.getElementById("urlCatModal");
    if (modal) modal.hidden = true;
  }

  function openBulkModal() {
    renderBulkSelects();
    const modal = document.getElementById("urlBulkModal");
    const input = document.getElementById("urlBulkInput");
    if (modal) modal.hidden = false;
    if (input) {
      input.value = "";
      setTimeout(() => input.focus(), 0);
    }
  }

  function closeBulkModal() {
    const modal = document.getElementById("urlBulkModal");
    if (modal) modal.hidden = true;
  }

  function buildBookmarkletCode() {
    const base = `${window.location.origin}${window.location.pathname}`;
    const fn = `(function(){var u=location.href,m=function(s){var e=document.querySelector(s);return e?e.getAttribute('content')||e.getAttribute('href')||'':''},t=m('meta[property="og:title"]')||m('meta[name="twitter:title"]')||document.title||u,i=m('meta[property="og:image:secure_url"]')||m('meta[property="og:image"]')||m('meta[name="twitter:image"]')||m('meta[name="twitter:image:src"]')||m('link[rel="image_src"]');if(i&&i.indexOf('//')===0)i='https:'+i;else if(i&&i.indexOf('/')===0)i=location.origin+i;var d='${base}?addUrl='+encodeURIComponent(u)+'&title='+encodeURIComponent(t)+'&thumb='+encodeURIComponent(i);var w=window.open(d,'_blank');if(!w)location.href=d;})();`;
    return `javascript:${fn}`;
  }

  function openBookmarkletModal() {
    const link = document.getElementById("urlBookmarkletLink");
    if (link) link.href = buildBookmarkletCode();
    const modal = document.getElementById("urlBookmarkletModal");
    if (modal) modal.hidden = false;
  }

  function closeBookmarkletModal() {
    const modal = document.getElementById("urlBookmarkletModal");
    if (modal) modal.hidden = true;
  }

  function handleIncomingUrlParam() {
    const params = new URLSearchParams(window.location.search);
    const rawUrl = params.get("addUrl");
    if (!rawUrl) return;
    const info = parseSiteUrl(rawUrl);
    if (!info) return;

    const title = (params.get("title") || "").trim() || info.fallbackTitle;
    const thumb = (params.get("thumb") || "").trim() || info.thumb || "";
    const existing = items.find((v) => v.url === info.url);

    if (existing) {
      if (thumb) existing.thumb = thumb;
      if (title && title !== info.fallbackTitle) existing.title = title;
      saveItems();
      notify(`登録済みURL「${existing.title}」の情報を更新しました`);
    } else {
      items.unshift({
        id: `url_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        url: info.url,
        title,
        domain: info.domain,
        favicon: info.favicon,
        thumb,
        folder: "main",
        categories: [],
        favorite: false,
        rating: 0,
        clicks: 0,
        createdAt: Date.now(),
      });
      saveItems();
      notify(`「${title}」をURLライブラリに追加しました`);
    }

    window.__growdashIncomingAdded = true;
    const cleanUrl = `${window.location.pathname}${window.location.hash || ""}`;
    window.history.replaceState({}, "", cleanUrl);
  }

  function setExtFetchUI(running, done = 0, total = 0) {
    const btn = document.getElementById("urlRefreshThumbsBtn");
    if (!btn) return;
    btn.disabled = false;
    btn.classList.toggle("is-active", running);
    if (running) {
      btn.textContent = `⏹ 停止 (${done}/${total})`;
      btn.title = "クリックでブラウザ自動取得を停止";
    } else {
      btn.textContent = "🌐 ブラウザ自動取得";
      btn.title = "Chrome拡張機能で未取得URLのサムネイル・タイトルを自動取得";
    }
  }

  function startExtFetch(targets, silentIfNoExt = false) {
    if (!targets.length) return false;
    if (document.documentElement.dataset.growdashExt !== "1") {
      if (!silentIfNoExt) {
        notify("Chrome拡張機能（chrome-extensionフォルダ）を読み込んでページをリロードしてください");
      }
      return false;
    }
    isExtFetching = true;
    setExtFetchUI(true, 0, targets.length);
    window.postMessage(
      {
        type: "GROWDASH_FETCH_THUMBS",
        items: targets.map((v) => ({ id: v.id, url: v.url })),
      },
      window.location.origin
    );
    return true;
  }

  let stopFallbackTimer = null;

  function stopExtFetch() {
    const btn = document.getElementById("urlRefreshThumbsBtn");
    if (!document.documentElement.dataset.growdashExtVer) {
      isExtFetching = false;
      setExtFetchUI(false);
      notify("拡張機能が旧版（v1.0.0）のため停止できません。chrome://extensions で拡張機能の再読み込み（↻）をしてページをリロードしてください");
      return;
    }
    if (btn) btn.textContent = "⏹ 停止中...";
    clearTimeout(stopFallbackTimer);
    stopFallbackTimer = setTimeout(() => {
      if (isExtFetching) {
        isExtFetching = false;
        setExtFetchUI(false);
        notify("停止応答がタイムアウトしました。chrome://extensions で拡張機能を再読み込みしてください");
      }
    }, 2500);
    window.postMessage({ type: "GROWDASH_STOP_THUMBS" }, window.location.origin);
  }

  function refreshMissingThumbnails() {
    if (isExtFetching) {
      stopExtFetch();
      return;
    }
    const targets = items.filter((v) => !v.thumb || v.title === v.domain);
    if (!targets.length) {
      notify("すべてのURLにサムネイルとタイトルが設定されています");
      return;
    }
    if (startExtFetch(targets, false)) {
      notify(`${targets.length}件をバックグラウンドタブで自動取得しています（もう一度押すと停止）`);
    }
  }

  async function handleBulkSubmit(e) {
    e.preventDefault();
    const raw = (document.getElementById("urlBulkInput")?.value || "").trim();
    const targetFolder = document.getElementById("urlBulkFolderSelect")?.value || "main";
    const category = (document.getElementById("urlBulkCategorySelect")?.value || "").trim();
    const rating = Math.min(5, Math.max(0, Number(document.getElementById("urlBulkRatingSelect")?.value) || 0));
    const skipDup = Boolean(document.getElementById("urlBulkSkipDup")?.checked);

    const lines = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    if (!lines.length) {
      notify("URLを1行以上入力してください");
      return;
    }

    const existingUrls = new Set(items.map((v) => v.url));
    const validInfos = [];
    let skipped = 0;
    let invalid = 0;

    lines.forEach((line) => {
      const info = parseSiteUrl(line);
      if (!info) {
        invalid++;
        return;
      }
      if (skipDup && existingUrls.has(info.url)) {
        skipped++;
        return;
      }
      existingUrls.add(info.url);
      validInfos.push(info);
    });

    if (!validInfos.length) {
      notify(skipped > 0 ? `すべて登録済みのためスキップしました（${skipped}件）` : "有効なURLが見つかりませんでした");
      return;
    }

    const submitBtn = document.getElementById("urlBulkSubmitBtn");
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = `登録中 (0/${validInfos.length})...`;
    }

    const now = Date.now();
    const created = validInfos.map((info, idx) => ({
      id: `url_${now}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
      url: info.url,
      title: info.fallbackTitle,
      domain: info.domain,
      favicon: info.favicon,
      thumb: info.thumb,
      folder: targetFolder,
      categories: category ? [category] : [],
      favorite: false,
      rating,
      clicks: 0,
      createdAt: now - idx,
    }));

    items = [...created, ...items];
    activeFolder = targetFolder;
    saveItems();
    renderAll();
    closeBulkModal();

    const summary = [`${created.length}件を追加しました`];
    if (skipped > 0) summary.push(`重複スキップ ${skipped}件`);
    if (invalid > 0) summary.push(`無効 ${invalid}件`);

    if (startExtFetch(created, true)) {
      notify(`${summary.join(" / ")}（ブラウザ自動取得を開始しました）`);
    } else {
      notify(`${summary.join(" / ")}（Chrome拡張機能を有効にすると自動でサムネ取得されます）`);
    }

    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = "一括登録する";
    }
  }

  function handleFormSubmit(e) {
    e.preventDefault();
    const urlInput = document.getElementById("urlUrlInput");
    const titleInput = document.getElementById("urlTitleInput");
    const categorySelect = document.getElementById("urlCategorySelect");
    const ratingSelect = document.getElementById("urlRatingSelect");
    const thumbInput = document.getElementById("urlThumbInput");

    const info = parseSiteUrl(urlInput?.value || "");
    if (!info) {
      notify("有効なURL（https://...）を入力してください");
      return;
    }

    const customTitle = (titleInput?.value || "").trim();
    const selectedCategory = (categorySelect?.value || "").trim();
    const rating = Math.min(5, Math.max(0, Number(ratingSelect?.value) || 0));
    const customThumb = (thumbInput?.value || "").trim();
    const title = customTitle || info.fallbackTitle;
    const thumb = customThumb || info.thumb || "";
    let fetchTarget = null;

    if (editingId) {
      const target = items.find((v) => v.id === editingId);
      if (target) {
        target.url = info.url;
        target.title = title;
        target.domain = info.domain;
        target.favicon = info.favicon;
        target.thumb = thumb;
        target.rating = rating;
        if (selectedCategory) {
          if (!(target.categories || []).includes(selectedCategory)) {
            target.categories = [selectedCategory, ...(target.categories || [])];
          }
        }
        if (!customTitle || !customThumb) fetchTarget = target;
      }
      notify("URL情報を更新しました");
    } else {
      const targetFolder = activeFolder === "all" || activeFolder === "archived" ? "main" : activeFolder;
      const createdItem = {
        id: `url_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        url: info.url,
        title,
        domain: info.domain,
        favicon: info.favicon,
        thumb,
        folder: targetFolder,
        categories: selectedCategory ? [selectedCategory] : [],
        favorite: false,
        rating,
        clicks: 0,
        createdAt: Date.now(),
      };
      items.unshift(createdItem);
      if (!customTitle || !customThumb) fetchTarget = createdItem;
      notify(`「${title}」を保存しました`);
    }

    saveItems();
    resetForm(true);
    renderAll();

    if (fetchTarget && (!fetchTarget.thumb || fetchTarget.title === info.fallbackTitle)) {
      startExtFetch([fetchTarget], true);
    }
  }

  function init() {
    if (!document.getElementById("urlTileGrid")) return;

    items = loadItems();
    categories = loadCategories();
    customFolders = loadCustomFolders();
    handleIncomingUrlParam();

    renderCategorySelect("");
    renderAll();

    document.getElementById("urlToggleAddBtn")?.addEventListener("click", () => {
      const form = document.getElementById("urlAddForm");
      const willOpen = form ? form.hidden : true;
      if (!willOpen && editingId) {
        resetForm(true);
      } else {
        setAddFormOpen(willOpen);
        if (willOpen) document.getElementById("urlUrlInput")?.focus();
      }
    });

    document.getElementById("urlAddForm")?.addEventListener("submit", handleFormSubmit);
    document.getElementById("urlCancelEditBtn")?.addEventListener("click", () => resetForm(true));

    document.getElementById("urlBulkOpenBtn")?.addEventListener("click", openBulkModal);
    document.getElementById("urlBookmarkletBtn")?.addEventListener("click", openBookmarkletModal);
    document.getElementById("closeUrlBookmarkletBtn")?.addEventListener("click", closeBookmarkletModal);
    document.getElementById("doneUrlBookmarkletBtn")?.addEventListener("click", closeBookmarkletModal);
    document.getElementById("urlBookmarkletModal")?.addEventListener("click", (e) => {
      if (e.target.id === "urlBookmarkletModal") closeBookmarkletModal();
    });
    document.getElementById("copyUrlBookmarkletBtn")?.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(buildBookmarkletCode());
        notify("URL 1クリック登録コードをコピーしました");
      } catch {
        notify("コピーに失敗しました。ボタンを右クリックしてリンクをコピーしてください");
      }
    });
    document.getElementById("closeUrlBulkBtn")?.addEventListener("click", closeBulkModal);
    document.getElementById("cancelUrlBulkBtn")?.addEventListener("click", closeBulkModal);
    document.getElementById("urlBulkModal")?.addEventListener("click", (e) => {
      if (e.target.id === "urlBulkModal") closeBulkModal();
    });
    document.getElementById("urlBulkForm")?.addEventListener("submit", handleBulkSubmit);

    document.getElementById("urlRefreshThumbsBtn")?.addEventListener("click", refreshMissingThumbnails);

    window.addEventListener("message", (event) => {
      if (event.source !== window) return;
      const msg = event.data;
      if (!msg) return;

      if (msg.type === "GROWDASH_THUMB_RESULT") {
        const target = items.find((v) => v.id === msg.id);
        if (target) {
          let changed = false;
          if (!target.thumb && msg.thumb) {
            target.thumb = msg.thumb;
            changed = true;
          }
          const info = parseSiteUrl(target.url);
          if (msg.title && (!target.title || target.title === target.domain || (info && target.title === info.fallbackTitle))) {
            target.title = msg.title;
            changed = true;
          }
          if (changed) {
            saveItems();
            renderGrid();
          }
        }
        if (isExtFetching) setExtFetchUI(true, msg.done, msg.total);
      } else if (msg.type === "GROWDASH_THUMB_DONE") {
        clearTimeout(stopFallbackTimer);
        if (!isExtFetching) return;
        isExtFetching = false;
        setExtFetchUI(false);
        if (msg.stopped) {
          notify(`ブラウザ自動取得を停止しました${msg.updated ? `（${msg.updated}件取得済み）` : ""}`);
        } else {
          notify(
            msg.updated
              ? `ブラウザから ${msg.updated}件のサムネイル/タイトルを取得しました`
              : "ブラウザから取得できるサムネイルがありませんでした"
          );
        }
      } else if (msg.type === "GROWDASH_THUMB_ERROR") {
        if (!isExtFetching) return;
        isExtFetching = false;
        setExtFetchUI(false);
        notify(msg.message || "拡張機能との通信に失敗しました。ページをリロードしてください");
      }
    });

    document.getElementById("urlFavFilterBtn")?.addEventListener("click", () => {
      onlyFavorites = !onlyFavorites;
      renderGrid();
    });

    document.getElementById("urlSortSelect")?.addEventListener("change", (e) => {
      sortBy = e.target.value;
      renderGrid();
    });

    document.getElementById("urlSearchInput")?.addEventListener("input", (e) => {
      searchQuery = e.target.value.trim();
      renderGrid();
    });

    document.getElementById("urlCatModalBtn")?.addEventListener("click", () => openCatModal(null));
    document.getElementById("closeUrlCatModalBtn")?.addEventListener("click", closeCatModal);
    document.getElementById("urlCatModal")?.addEventListener("click", (e) => {
      if (e.target.id === "urlCatModal") closeCatModal();
    });

    document.getElementById("urlCatSearchInput")?.addEventListener("input", (e) => {
      catSearchQuery = e.target.value.trim();
      renderCategories();
    });

    document.getElementById("urlCatAddForm")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const input = document.getElementById("urlNewCatInput");
      const name = (input?.value || "").trim();
      if (!name) return;
      if (!categories.includes(name)) {
        categories.push(name);
        saveCategories();
        renderCategorySelect("");
      }
      if (catModalItemId) {
        const target = items.find((v) => v.id === catModalItemId);
        if (target && !(target.categories || []).includes(name)) {
          target.categories = [...(target.categories || []), name];
          saveItems();
          renderGrid();
        }
      }
      if (input) input.value = "";
      renderCategories();
      notify(`カテゴリー「${name}」を追加しました`);
    });

    document.getElementById("urlTagBar")?.addEventListener("click", (e) => {
      const toggleBtn = e.target.closest("[data-toggle-url-cat]");
      if (toggleBtn && catModalItemId) {
        const cat = toggleBtn.dataset.toggleUrlCat;
        const target = items.find((v) => v.id === catModalItemId);
        if (!target) return;
        const current = new Set(target.categories || []);
        if (current.has(cat)) current.delete(cat);
        else current.add(cat);
        target.categories = [...current];
        saveItems();
        renderCategories();
        renderGrid();
        return;
      }

      const renameBtn = e.target.closest("[data-rename-url-cat]");
      if (renameBtn) {
        const oldName = renameBtn.dataset.renameUrlCat;
        const nextRaw = window.prompt("カテゴリー名を変更", oldName);
        if (nextRaw === null) return;
        const newName = nextRaw.trim();
        if (!newName || newName === oldName) return;
        if (categories.includes(newName)) {
          categories = categories.filter((c) => c !== oldName);
        } else {
          categories = categories.map((c) => (c === oldName ? newName : c));
        }
        items.forEach((v) => {
          if ((v.categories || []).includes(oldName)) {
            v.categories = [...new Set(v.categories.map((c) => (c === oldName ? newName : c)))];
          }
        });
        if (activeCategory === oldName) activeCategory = newName;
        saveCategories();
        saveItems();
        renderCategorySelect("");
        renderAll();
        notify(`カテゴリー名を「${newName}」に変更しました`);
        return;
      }

      const delBtn = e.target.closest("[data-del-url-cat]");
      if (delBtn) {
        const cat = delBtn.dataset.delUrlCat;
        if (!window.confirm(`カテゴリー「${cat}」を削除しますか？（URL本体は残ります）`)) return;
        categories = categories.filter((c) => c !== cat);
        items.forEach((v) => {
          v.categories = (v.categories || []).filter((c) => c !== cat);
        });
        if (activeCategory === cat) activeCategory = "all";
        saveCategories();
        saveItems();
        renderCategorySelect("");
        renderAll();
        notify(`カテゴリー「${cat}」を削除しました`);
        return;
      }

      const catBtn = e.target.closest("[data-url-cat]");
      if (catBtn) {
        const nextCat = catBtn.dataset.urlCat;
        activeCategory = activeCategory === nextCat && nextCat !== "all" ? "all" : nextCat;
        renderAll();
        closeCatModal();
      }
    });

    document.getElementById("urlFolderAddForm")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const input = document.getElementById("urlNewFolderInput");
      const name = (input?.value || "").trim();
      if (!name) return;
      if (getAllFolders().some((f) => f.name === name)) {
        notify("同じ名前のフォルダがすでにあります");
        return;
      }
      const newFolder = { id: `uf_${Date.now().toString(36)}`, name, icon: "📂", system: false };
      customFolders.push(newFolder);
      saveCustomFolders();
      activeFolder = newFolder.id;
      if (input) input.value = "";
      renderAll();
      notify(`フォルダ「${name}」を作成しました`);
    });

    const urlFolderBar = document.getElementById("urlFolderBar");
    urlFolderBar?.addEventListener("click", (e) => {
      const delBtn = e.target.closest("[data-del-url-folder]");
      if (delBtn) {
        const fid = delBtn.dataset.delUrlFolder;
        const target = customFolders.find((f) => f.id === fid);
        if (!target) return;
        if (!window.confirm(`フォルダ「${target.name}」を削除しますか？（中のURLは「メイン」に移動します）`)) return;
        customFolders = customFolders.filter((f) => f.id !== fid);
        items.forEach((v) => {
          if (v.folder === fid) v.folder = "main";
        });
        if (activeFolder === fid) activeFolder = "main";
        saveCustomFolders();
        saveItems();
        renderAll();
        notify(`フォルダ「${target.name}」を削除しました`);
        return;
      }

      const tabBtn = e.target.closest("[data-url-folder]");
      if (tabBtn) {
        activeFolder = tabBtn.dataset.urlFolder;
        renderAll();
      }
    });

    urlFolderBar?.addEventListener("dragstart", (e) => {
      const wrap = e.target.closest("[data-url-folder-drag-id]");
      if (!wrap) return;
      draggingFolderId = wrap.dataset.urlFolderDragId;
      wrap.classList.add("is-dragging");
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", draggingFolderId);
    });

    urlFolderBar?.addEventListener("dragend", () => {
      draggingFolderId = null;
      urlFolderBar.querySelectorAll(".is-dragging, .is-drag-over").forEach((el) => {
        el.classList.remove("is-dragging", "is-drag-over");
      });
    });

    urlFolderBar?.addEventListener("dragover", (e) => {
      const wrap = e.target.closest("[data-url-folder-drag-id]");
      if (!wrap || !draggingFolderId || wrap.dataset.urlFolderDragId === draggingFolderId) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      wrap.classList.add("is-drag-over");
    });

    urlFolderBar?.addEventListener("dragleave", (e) => {
      const wrap = e.target.closest("[data-url-folder-drag-id]");
      if (wrap) wrap.classList.remove("is-drag-over");
    });

    urlFolderBar?.addEventListener("drop", (e) => {
      const wrap = e.target.closest("[data-url-folder-drag-id]");
      if (!wrap || !draggingFolderId) return;
      const toId = wrap.dataset.urlFolderDragId;
      if (toId === draggingFolderId) return;
      e.preventDefault();
      wrap.classList.remove("is-drag-over");
      const fromIdx = customFolders.findIndex((f) => f.id === draggingFolderId);
      const toIdx = customFolders.findIndex((f) => f.id === toId);
      if (fromIdx < 0 || toIdx < 0) return;
      const [moved] = customFolders.splice(fromIdx, 1);
      customFolders.splice(toIdx, 0, moved);
      saveCustomFolders();
      renderAll();
    });

    const grid = document.getElementById("urlTileGrid");
    grid?.addEventListener("click", (e) => {
      const openLink = e.target.closest("[data-open-url]");
      if (openLink) {
        const id = openLink.dataset.openUrl;
        const target = items.find((v) => v.id === id);
        if (target) {
          target.clicks = (target.clicks || 0) + 1;
          saveItems();
          renderGrid();
        }
        return;
      }

      const favBtn = e.target.closest("[data-fav-url]");
      if (favBtn) {
        const target = items.find((v) => v.id === favBtn.dataset.favUrl);
        if (!target) return;
        target.favorite = !target.favorite;
        saveItems();
        renderGrid();
        return;
      }

      const starBtn = e.target.closest("[data-rate-url]");
      if (starBtn) {
        const target = items.find((v) => v.id === starBtn.dataset.rateUrl);
        if (!target) return;
        const star = Number(starBtn.dataset.star) || 0;
        target.rating = target.rating === star ? 0 : star;
        saveItems();
        renderGrid();
        return;
      }

      const catBtn = e.target.closest("[data-edit-url-cats]");
      if (catBtn) {
        openCatModal(catBtn.dataset.editUrlCats);
        return;
      }

      const archBtn = e.target.closest("[data-move-archived]");
      if (archBtn) {
        const target = items.find((v) => v.id === archBtn.dataset.moveArchived);
        if (!target) return;
        const toMain = (target.folder || "main") === "archived";
        target.folder = toMain ? "main" : "archived";
        saveItems();
        renderAll();
        notify(toMain ? "メインフォルダに戻しました" : "アーカイブへ移動しました");
        return;
      }

      const editBtn = e.target.closest("[data-edit-url]");
      if (editBtn) {
        startEdit(editBtn.dataset.editUrl);
        return;
      }

      const delBtn = e.target.closest("[data-del-url]");
      if (delBtn) {
        const id = delBtn.dataset.delUrl;
        const target = items.find((v) => v.id === id);
        if (!target) return;
        if (!window.confirm(`「${target.title}」を完全に削除しますか？`)) return;
        items = items.filter((v) => v.id !== id);
        if (editingId === id) resetForm(true);
        saveItems();
        renderAll();
        notify("URLを削除しました");
      }
    });

    grid?.addEventListener("change", (e) => {
      const sel = e.target.closest("[data-url-folder-select]");
      if (!sel) return;
      const target = items.find((v) => v.id === sel.dataset.urlFolderSelect);
      if (!target) return;
      target.folder = sel.value;
      saveItems();
      renderAll();
      notify(`「${getFolderName(sel.value)}」へ移動しました`);
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        closeCatModal();
        closeBulkModal();
        closeBookmarkletModal();
      }
    });
  }

  document.addEventListener("DOMContentLoaded", init);

  return {
    init,
    render: renderAll,
  };
})();
